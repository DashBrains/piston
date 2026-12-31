import { isDeepStrictEqual } from 'node:util'
import { env } from 'cloudflare:workers'

interface JobType {
  readonly name: string
  readonly prototype: { readonly '~enqueueArgs': unknown }
}

type ExpectedArgs<J extends JobType> =
  unknown extends J['prototype']['~enqueueArgs']
    ? []
    : [args?: J['prototype']['~enqueueArgs']]

interface Message {
  readonly job: string
  readonly args: unknown
}

type RunJob = (body: Message) => Promise<void>

interface TestSchedule {
  readonly crons: readonly string[]
  readonly cronKey: (cron: string) => string
  readonly scheduled: (controller: { readonly cron: string }) => Promise<void>
}

class JobRecorder {
  readonly messages: Message[] = []
  next = 0

  constructor(
    readonly runJob: RunJob,
    readonly schedule: TestSchedule | undefined,
  ) {}

  async send(body: Message): Promise<void> {
    this.messages.push(structuredClone(body))
  }

  async sendBatch(batch: Iterable<{ readonly body: Message }>): Promise<void> {
    for (const { body } of batch) this.messages.push(structuredClone(body))
  }
}

/** Installs a fresh producer for the current test. */
export async function withRecordedJobs(
  runTest: () => Promise<void>,
  runJob: RunJob,
  schedule?: TestSchedule,
): Promise<void> {
  // A loopback fetch starts a new execution context with the original env.
  // pistonTest runs tests in this Worker one at a time.
  const original = Object.getOwnPropertyDescriptor(env, 'JOBS')

  Object.defineProperty(env, 'JOBS', {
    configurable: true,
    value: new JobRecorder(runJob, schedule),
  })

  try {
    await runTest()
  } finally {
    if (original) Object.defineProperty(env, 'JOBS', original)
    else Reflect.deleteProperty(env, 'JOBS')
  }
}

/** Calls the application's scheduled handler with the current test's queue. */
export async function runSchedule(cron: string): Promise<void> {
  const schedule = recorder().schedule

  if (schedule !== undefined) {
    const key = schedule.cronKey(cron)

    if (schedule.crons.some((entry) => schedule.cronKey(entry) === key)) {
      await schedule.scheduled({ cron })

      return
    }
  }

  const known = schedule?.crons.join(', ') || '(none)'

  throw new Error(
    `No schedule for cron ${JSON.stringify(cron)}. Known crons: ${known}.`,
  )
}

function recorder(): JobRecorder {
  if (env.JOBS instanceof JobRecorder) return env.JOBS

  throw new Error(
    'Job assertions require pistonTest() and an application that depends on @pistonjs/jobs.',
  )
}

export function assertEnqueued<J extends JobType>(
  job: J,
  ...args: ExpectedArgs<NoInfer<J>>
): void {
  assertQueued(job.name, args[0], true)
}

export function assertNotEnqueued<J extends JobType>(
  job: J,
  ...args: ExpectedArgs<NoInfer<J>>
): void {
  assertQueued(job.name, args[0], false)
}

function assertQueued(job: string, args: unknown, expected: boolean): void {
  const { messages } = recorder()

  // The queue carries JSON, which leaves out undefined properties.
  const encoded = JSON.stringify(args)

  const queuedArgs: unknown =
    encoded === undefined ? undefined : JSON.parse(encoded)

  const found = messages.some(
    (message) =>
      message.job === job &&
      (args === undefined || isDeepStrictEqual(message.args, queuedArgs)),
  )

  if (found === expected) return

  const wanted = args === undefined ? job : `${job} ${encoded}`

  const actual = messages.map(
    (message) => `${message.job} ${JSON.stringify(message.args)}`,
  )

  const outcome = expected ? 'to be enqueued' : 'to stay off the queue'

  throw new Error(
    `Expected ${wanted} ${outcome}. Enqueued jobs: ${actual.join(', ') || '(none)'}.`,
  )
}

/** Runs the recorded jobs in order, including any jobs they enqueue. */
export async function runJobs(): Promise<void> {
  const queue = recorder()
  const limit = queue.next + 1000

  while (queue.next < queue.messages.length) {
    if (queue.next === limit) {
      throw new Error(
        'runJobs() reached 1000 jobs with work still waiting. Check for jobs that keep enqueueing each other.',
      )
    }

    const message = queue.messages[queue.next]
    queue.next += 1

    if (message !== undefined) await queue.runJob(message)
  }
}
