import * as z from 'zod'
import {
  Job,
  type JobClass,
  parseArgs,
  performJob,
  retryLimit,
} from '../job.js'
import {
  type FailedJobMessage,
  type JobMessage,
  failedJobMessage,
  jobMessageSchema,
} from '../message.js'
import { type InvalidArguments, objectRunner } from '../object-context.js'
import {
  type LoadedClasses,
  asError,
  jsonBody,
  logFailure,
  retryDelay,
} from './delivery.js'
import { consumeFailedBatch, validateFailedJob } from './failed-consumer.js'

interface JobBindings {
  readonly FAILED_JOBS: Pick<Queue<FailedJobMessage>, 'send'>
}

type QueueHandler = (batch: MessageBatch, env: JobBindings) => Promise<void>

/** piston objects migrate sends this job to each object. */
const migrateObjectJob = '~piston:migrate-object'
const migrationArgs = z.object({ versions: z.array(z.string()) })

export function createJobConsumer(
  classes: LoadedClasses,
  failedQueueName: string | undefined,
  random: () => number = Math.random,
): QueueHandler {
  validateFailedJob(classes)

  return async (batch, { FAILED_JOBS }) => {
    // Without the name, a failed job would run again as a new one.
    if (failedQueueName === undefined) {
      throw new Error(
        'This Worker does not know its failed queue. Build it with piston() in vite.config.ts.',
      )
    }

    if (batch.queue === failedQueueName) {
      await consumeFailedBatch(batch, classes, random)

      return
    }

    await Promise.all(
      batch.messages.map((message) =>
        consume(message, classes, FAILED_JOBS, random),
      ),
    )
  }
}

/** Runs one recorded job inside the test's current binding context. */
export async function runQueuedJob(
  classes: LoadedClasses,
  body: unknown,
): Promise<void> {
  const message = jobMessageSchema.parse(body)
  const job = findJob(classes, message.job)
  const run = await jobRun(message, job)

  try {
    await run()
  } catch (error) {
    if (!missingRecord(error)) throw error

    logFailure(message.job, 1, 'dropped', error)
  }
}

async function consume(
  message: Message,
  classes: LoadedClasses,
  failedQueue: JobBindings['FAILED_JOBS'],
  random: () => number,
): Promise<void> {
  const { attempts } = message
  const decoded = jobMessageSchema.safeParse(message.body)

  if (!decoded.success) {
    await fail(
      message,
      { job: '<unknown>', args: jsonBody(message.body) },
      new Error('The queue message is not a Piston job.'),
      failedQueue,
      random,
    )

    return
  }

  const body = decoded.data
  let run: () => Promise<void>
  let retries: number

  try {
    const job = findJob(classes, body.job)
    // Six growing waits add up to 38 minutes, for objects that run older code.
    retries = job === undefined ? 6 : retryLimit(job)

    if (attempts > retries + 1) {
      throw new Error(
        `${body.job} used all its attempts without a recorded result.`,
      )
    }

    run = await jobRun(body, job)
  } catch (error) {
    await fail(message, body, asError(error), failedQueue, random)

    return
  }

  try {
    await run()
  } catch (error) {
    if (error instanceof ObjectJobInvalid || cannotMigrate(body, error)) {
      await fail(message, body, asError(error), failedQueue, random)
    } else if (missingRecord(error)) {
      logFailure(body.job, attempts, 'dropped', error)
      message.ack()
    } else if (attempts <= retries) {
      const delay = retryDelay(attempts, random)

      logFailure(
        body.job,
        attempts,
        `retrying in ${delay} seconds`,
        asError(error),
      )

      message.retry({ delaySeconds: delay })
    } else {
      await fail(message, body, asError(error), failedQueue, random)
    }

    return
  }

  message.ack()
}

/**
 * Decides where a job runs before it starts, so an unknown class is no retry.
 * An object reads the arguments itself, because their schema may use its models.
 */
async function jobRun(
  { object, ...body }: JobMessage,
  job: JobClass | undefined,
): Promise<() => Promise<void>> {
  if (object === undefined) {
    if (job === undefined) {
      throw new Error(`${body.job} requires a Durable Object target.`)
    }

    const args = await parseArgs(job, body.args)

    return () => performJob(job, args)
  }

  const runInObject = objectRunner(object.class)

  return async () => {
    const invalid = await runInObject(object.name, body.job, body.args)

    if (invalid !== undefined) throw new ObjectJobInvalid(invalid)
  }
}

/** The arguments failed inside the object, so another attempt would too. */
class ObjectJobInvalid extends Error {
  constructor({ name, message, stack }: InvalidArguments) {
    super(message)
    this.name = name

    if (stack !== undefined) this.stack = stack
  }
}

/** Runs a job that the queue consumer sent into this object. */
export async function runObjectJob(
  classes: LoadedClasses,
  jobName: string,
  rawArgs: unknown,
  appliedMigrations?: () => readonly string[],
): Promise<InvalidArguments | undefined> {
  const job = findJob(classes, jobName)

  if (job === undefined) {
    if (appliedMigrations === undefined) {
      throw new Error(`${jobName} requires a Durable Object target.`)
    }

    const parsed = migrationArgs.safeParse(rawArgs)

    if (!parsed.success) {
      const { name, message, stack } = parsed.error

      return { name, message, stack }
    }

    const applied = new Set(appliedMigrations())

    const missing = parsed.data.versions.find(
      (version) => !applied.has(version),
    )

    if (missing !== undefined) {
      throw new Error(
        `The Durable Object is still running older code. Migration version ${missing} has not been applied.`,
      )
    }

    return undefined
  }

  let args: unknown

  try {
    args = await parseArgs(job, rawArgs)
  } catch (error) {
    const { name, message, stack } = asError(error)

    return { name, message, stack }
  }

  await performJob(job, args)

  return undefined
}

function findJob(classes: LoadedClasses, name: string): JobClass | undefined {
  if (name === migrateObjectJob) return undefined

  // The class name survives the build even if an export uses another name.
  for (const value of Object.values(classes)) {
    if (
      typeof value === 'function' &&
      value.name === name &&
      value.prototype instanceof Job
    ) {
      return value as JobClass
    }
  }

  throw new Error(`No job class named ${name} is loaded.`)
}

async function fail(
  message: Message,
  body: JobMessage,
  error: Error,
  failedQueue: JobBindings['FAILED_JOBS'],
  random: () => number,
): Promise<void> {
  try {
    const failure = failedJobMessage(body, error, {
      messageId: message.id,
      attempts: message.attempts,
      failedAt: new Date().toISOString(),
    })

    await failedQueue.send(failure, { contentType: 'json' })
  } catch (cause) {
    const delay = retryDelay(message.attempts, random)

    logFailure(
      body.job,
      message.attempts,
      `could not send to FAILED_JOBS, retrying in ${delay} seconds`,
      new AggregateError(
        [error, asError(cause)],
        'Could not send the failed job.',
      ),
    )

    message.retry({ delaySeconds: delay })

    return
  }

  logFailure(body.job, message.attempts, 'sent to FAILED_JOBS', error)
  message.ack()
}

/** The object's own data breaks the migration, so another attempt would too. */
function cannotMigrate({ job }: JobMessage, error: unknown): boolean {
  return job === migrateObjectJob && asError(error).name === 'MigrationFailed'
}

function missingRecord(error: unknown): error is Error {
  return error instanceof Error && error.name === 'RecordNotFound'
}
