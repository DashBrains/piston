import {
  type JobFailure,
  failedJobMessageSchema,
  jobMessageSchema,
} from '../message.js'
import {
  type LoadedClasses,
  asError,
  jsonBody,
  logFailure,
  retryDelay,
} from './delivery.js'

interface FailedJobRecorder {
  record(failure: JobFailure): unknown
}

export function validateFailedJob(classes: LoadedClasses): void {
  findFailedJob(classes)
}

export async function consumeFailedBatch(
  batch: MessageBatch,
  classes: LoadedClasses,
  random: () => number,
): Promise<void> {
  const failedJob = findFailedJob(classes)

  if (failedJob === undefined) {
    throw new Error('No FailedJob class is loaded.')
  }

  await Promise.all(
    batch.messages.map((message) => consumeFailed(message, failedJob, random)),
  )
}

function findFailedJob(classes: LoadedClasses): FailedJobRecorder | undefined {
  for (const [key, value] of Object.entries(classes)) {
    const matches =
      key === 'FailedJob' ||
      (typeof value === 'function' && value.name === 'FailedJob')

    if (!matches) continue

    if (
      typeof value !== 'function' ||
      typeof (value as { record?: unknown }).record !== 'function'
    ) {
      throw new Error('FailedJob must define a static record(failure) method.')
    }

    return value as unknown as FailedJobRecorder
  }

  return undefined
}

async function consumeFailed(
  message: Message,
  failedJob: FailedJobRecorder,
  random: () => number,
): Promise<void> {
  const failure = toJobFailure(message)

  try {
    await failedJob.record(failure)
  } catch (error) {
    const delay = retryDelay(message.attempts, random)

    logFailure(
      failure.job,
      message.attempts,
      `could not record failure, retrying in ${delay} seconds`,
      asError(error),
    )

    message.retry({ delaySeconds: delay })

    return
  }

  message.ack()
}

function toJobFailure(message: Message): JobFailure {
  const recorded = failedJobMessageSchema.safeParse(message.body)

  if (recorded.success) {
    const { messageId, job, args, error, attempts, failedAt } = recorded.data

    return {
      messageId,
      job: job.trim() === '' ? '<unknown>' : job,
      args,
      error: {
        name: error.name.trim() === '' ? 'Error' : error.name,
        message: error.message,
        stack: error.stack === '' ? null : error.stack,
      },
      attempts,
      failedAt: parseFailedAt(failedAt, message.timestamp),
    }
  }

  const original = jobMessageSchema.safeParse(message.body)

  if (original.success) {
    const { job, args } = original.data

    return {
      messageId: message.id,
      job: job.trim() === '' ? '<unknown>' : job,
      args,
      error: {
        name: 'Error',
        message:
          'Cloudflare Queues moved this job to the failed queue without an error record.',
        stack: null,
      },
      attempts: 0,
      failedAt: message.timestamp,
    }
  }

  return {
    messageId: message.id,
    job: '<unknown>',
    args: jsonBody(message.body),
    error: {
      name: 'Error',
      message: 'The failed queue message is not a Piston job.',
      stack: null,
    },
    attempts: 0,
    failedAt: message.timestamp,
  }
}

function parseFailedAt(value: string, fallback: Date): Date {
  const parsed = new Date(value)

  return Number.isNaN(parsed.getTime()) ? fallback : parsed
}
