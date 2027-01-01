import { type WorkerConfig } from '@cloudflare/vite-plugin'

const maxQueueName = 63

// Jobs in one batch would share its CPU limit and its crashes.
const consumerDefaults = {
  type: 'queue',
  maxRetries: 100,
  maxBatchSize: 1,
} as const

const fixedSettings = ['maxRetries', 'maxBatchSize', 'deadLetterQueue'] as const

type JobBinding = 'JOBS' | 'FAILED_JOBS'
type Triggers = NonNullable<WorkerConfig['triggers']>
type QueueTrigger = Extract<Triggers[number], { type: 'queue' }>
type QueueBinding = Extract<
  NonNullable<WorkerConfig['env']>[string],
  { type: 'queue' }
>

/** Adds the job producers and consumers. Returns the failed queue name. */
export function configureJobQueues(
  worker: WorkerConfig,
  hasFailedJob: boolean,
): string {
  const jobs = producer(worker, 'JOBS', `${worker.name}-jobs`)
  const failed = producer(worker, 'FAILED_JOBS', `${worker.name}-jobs-failed`)

  if (jobs.name === failed.name) {
    throw new Error(
      `The Worker bindings JOBS and FAILED_JOBS must use different queues. Both use ${jobs.name}.`,
    )
  }

  const triggers = [...(worker.triggers ?? [])]

  // A Worker has one queue handler, which would run these messages as jobs.
  const other = triggers.find(
    (trigger) =>
      trigger.type === 'queue' &&
      trigger.name !== jobs.name &&
      trigger.name !== failed.name,
  )

  if (other?.type === 'queue') {
    throw new Error(
      `The queue ${other.name} has a trigger in cloudflare.config.ts, but Piston's job consumer handles every queue of this Worker. Consume it in another Worker.`,
    )
  }

  addConsumer(
    triggers,
    { ...consumerDefaults, name: jobs.name, deadLetterQueue: failed.name },
    true,
  )

  addConsumer(
    triggers,
    { ...consumerDefaults, name: failed.name },
    hasFailedJob,
  )

  worker.env = { ...worker.env, JOBS: jobs, FAILED_JOBS: failed }
  worker.triggers = triggers

  return failed.name
}

function producer(
  worker: WorkerConfig,
  binding: JobBinding,
  defaultName: string,
): QueueBinding & { name: string } {
  const declared = worker.env?.[binding]

  if (declared !== undefined && declared.type !== 'queue') {
    throw new Error(`The Worker binding ${binding} must be a queue.`)
  }

  const name = declared?.name ?? defaultName

  if (name === '') {
    throw new Error(
      `The queue name of ${binding} in cloudflare.config.ts is empty.`,
    )
  }

  if (name.length > maxQueueName) {
    throw new Error(
      `The queue name ${name} has ${name.length} characters. Cloudflare allows ${maxQueueName}. Set a shorter name for ${binding} in cloudflare.config.ts.`,
    )
  }

  return { ...declared, type: 'queue', name }
}

function addConsumer(
  triggers: Triggers,
  consumer: QueueTrigger,
  isUsed: boolean,
): void {
  const matches = triggers.filter(
    (trigger): trigger is QueueTrigger =>
      trigger.type === 'queue' && trigger.name === consumer.name,
  )

  const [declared] = matches

  if (matches.length > 1) {
    throw new Error(
      `The queue ${consumer.name} has more than one consumer trigger in cloudflare.config.ts.`,
    )
  }

  if (declared === undefined) {
    if (isUsed) triggers.push(consumer)

    return
  }

  if (!isUsed) {
    throw new Error(
      `The queue ${consumer.name} has a trigger in cloudflare.config.ts, but no FailedJob class reads it. Run piston generate failed-jobs, or remove the trigger.`,
    )
  }

  for (const setting of fixedSettings) {
    const expected = consumer[setting]

    if (declared[setting] !== undefined && declared[setting] !== expected) {
      const requirement =
        expected === undefined
          ? 'requires it to be unset'
          : `sets it to ${expected}`

      throw new Error(
        `The queue ${consumer.name} cannot override ${setting}. Piston ${requirement}.`,
      )
    }
  }

  triggers[triggers.indexOf(declared)] = { ...declared, ...consumer }
}
