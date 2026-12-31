import * as z from 'zod'
import { type Json, jsonRoundTrip } from './json.js'

export const jobObjectSchema = z.object({
  class: z.string().min(1),
  name: z.string().min(1),
})

export type JobObject = z.output<typeof jobObjectSchema>

export const jobMessageSchema = z.object({
  job: z.string(),
  // Keep the input exactly as it reached the queue, including its JSON keys.
  args: z.custom<Json>((value) => jsonRoundTrip(value) !== undefined),
  object: jobObjectSchema.optional(),
})

export type JobMessage = z.output<typeof jobMessageSchema>

export const failedJobMessageSchema = jobMessageSchema.extend({
  /** The id of the job's own message, the same if the failure is sent twice. */
  messageId: z.string(),
  error: z.object({
    name: z.string(),
    message: z.string(),
    stack: z.string(),
  }),
  attempts: z.int().min(0),
  failedAt: z.string(),
})

export type FailedJobMessage = z.output<typeof failedJobMessageSchema>

export interface JobFailure {
  readonly messageId: string
  readonly job: string
  readonly args: Json
  readonly object?: JobObject | undefined
  readonly error: {
    readonly name: string
    readonly message: string
    readonly stack: string | null
  }
  readonly attempts: number
  readonly failedAt: Date
}

// Cloudflare measures decimal KB and includes about 100 bytes of metadata.
const queueOverhead = 100
export const maxMessageBytes = 128_000
export const maxBatchBytes = 256_000
export const maxBatchCount = 100
export const maxDelaySeconds = 24 * 60 * 60
// The waits of 17 retries can add up to more than the 4 days that Queues keeps
// a message by default. A deleted message leaves no record.
export const maxRetries = 16

const encoder = new TextEncoder()

export function messageBytes(message: JobMessage): number {
  return encoder.encode(JSON.stringify(message)).byteLength + queueOverhead
}

export function failedJobMessage(
  body: JobMessage,
  error: Error,
  delivery: Pick<FailedJobMessage, 'messageId' | 'attempts' | 'failedAt'>,
): FailedJobMessage {
  const failure = {
    name: error.name,
    message: error.message,
    stack: error.stack ?? '',
  }

  const message = { ...body, ...delivery, error: failure }

  // Keep the arguments and prefer the error name and message over the stack.
  for (const field of ['stack', 'message', 'name'] as const) {
    if (messageBytes(message) <= maxMessageBytes) return message

    const value = failure[field]
    let low = 0
    let high = value.length

    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      failure[field] = value.slice(0, middle)

      if (messageBytes(message) <= maxMessageBytes) low = middle
      else high = middle - 1
    }

    failure[field] = value.slice(0, low)
  }

  if (messageBytes(message) <= maxMessageBytes) return message

  // Piston never sends arguments this large, but other producers can.
  return {
    ...message,
    job: message.job.slice(0, 200),
    args: null,
    ...(message.object !== undefined && {
      object: {
        class: message.object.class.slice(0, 200),
        name: message.object.name.slice(0, 200),
      },
    }),
    error: {
      name: 'Error',
      message:
        'The job failed and its arguments exceed the Cloudflare Queues 128 KB message limit.',
      stack: '',
    },
  }
}

/** Reserves enough room to send a failure even when the arguments are large. */
export function checkedMessageBytes(message: JobMessage): number {
  const minimumFailure: FailedJobMessage = {
    ...message,
    messageId: '0'.repeat(32),
    attempts: maxRetries + 1,
    failedAt: '2000-01-01T00:00:00.000Z',
    error: { name: 'Error', message: '', stack: '' },
  }

  if (messageBytes(minimumFailure) > maxMessageBytes) {
    throw new RangeError(
      `${message.job} arguments leave no room for failure details within the Cloudflare Queues 128 KB message limit.`,
    )
  }

  return messageBytes(message)
}
