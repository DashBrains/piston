import { env } from 'cloudflare:workers'
import { jsonRoundTrip } from './json.js'
import {
  type JobMessage,
  type JobObject,
  checkedMessageBytes,
  maxBatchBytes,
  maxBatchCount,
  maxDelaySeconds,
} from './message.js'
import { currentJobObject } from './object-context.js'

export interface EnqueueJobInput {
  readonly job: string
  readonly args: unknown
  readonly object?: JobObject | null | undefined
}

const secondsPerUnit = { second: 1, minute: 60, hour: 3600 }

type Unit = keyof typeof secondsPerUnit
export type JobDelay = `${bigint} ${Unit | `${Unit}s`}`

export function delaySeconds(delay: JobDelay): number {
  const match = /^(\d+) (second|minute|hour)s?$/.exec(delay)
  const unit = match?.[2] as Unit | undefined

  if (unit === undefined) {
    throw new TypeError(
      'A job delay must be a whole number of seconds, minutes or hours.',
    )
  }

  const seconds = Number(match?.[1]) * secondsPerUnit[unit]

  if (seconds > maxDelaySeconds) {
    throw new RangeError(
      'A job delay cannot exceed the Cloudflare Queues 24 hour limit.',
    )
  }

  return seconds
}

export function jobsQueue(): Queue<JobMessage> {
  const { JOBS } = env as { JOBS?: Queue<JobMessage> }

  if (JOBS === undefined) {
    throw new Error(
      'There is no queue binding named JOBS here. In a Worker, add piston() to vite.config.ts or pistonTest() to vitest.config.ts.',
    )
  }

  return JOBS
}

/** Sends a job to the queue by class name without loading the class. */
export async function enqueueJob({
  job,
  args,
  object,
}: EnqueueJobInput): Promise<void> {
  if (job.trim() === '') {
    throw new TypeError('A job name cannot be empty.')
  }

  const encoded = jsonRoundTrip(args)

  if (encoded === undefined) {
    throw new TypeError(`${job} arguments must round-trip through JSON.`)
  }

  const target = resolveJobObject(object)

  const body: JobMessage =
    target === undefined
      ? { job, args: JSON.parse(encoded) }
      : { job, args: JSON.parse(encoded), object: target }

  checkedMessageBytes(body)
  await jobsQueue().send(body, { contentType: 'json' })
}

function resolveJobObject(
  object: JobObject | null | undefined,
): JobObject | undefined {
  if (object === null) return undefined
  if (object === undefined) return currentJobObject()

  if (object.class.trim() === '' || object.name.trim() === '') {
    throw new TypeError(
      'A job object must include a non-empty class name and object name.',
    )
  }

  return { class: object.class, name: object.name }
}

interface EnqueuedMessage {
  readonly body: JobMessage
  readonly bytes: number
}

export async function enqueueAll(
  messages: readonly EnqueuedMessage[],
): Promise<void> {
  if (messages.length === 0) return

  const queue = jobsQueue()
  let batch: MessageSendRequest<JobMessage>[] = []
  let bytes = 0
  let queued = 0

  try {
    for (const message of messages) {
      if (
        batch.length === maxBatchCount ||
        bytes + message.bytes > maxBatchBytes
      ) {
        await queue.sendBatch(batch)
        queued += batch.length
        batch = []
        bytes = 0
      }

      batch.push({ body: message.body, contentType: 'json' })
      bytes += message.bytes
    }

    await queue.sendBatch(batch)
  } catch (cause) {
    if (queued === 0) throw cause

    throw new Error(
      `Cloudflare Queues accepted ${queued} of ${messages.length} jobs before a batch failed.`,
      { cause },
    )
  }
}
