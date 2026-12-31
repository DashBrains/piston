import { env } from 'cloudflare:workers'
import {
  type JobMessage,
  maxBatchBytes,
  maxBatchCount,
  maxDelaySeconds,
} from './message.js'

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
      'There is no queue binding named JOBS here. In db/seeds.ts, run the job with now(). In a Worker, add piston() to vite.config.ts or pistonTest() to vitest.config.ts.',
    )
  }

  return JOBS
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
