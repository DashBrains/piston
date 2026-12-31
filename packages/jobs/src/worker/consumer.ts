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

export function createJobConsumer(
  classes: LoadedClasses,
  random: () => number = Math.random,
): QueueHandler {
  validateFailedJob(classes)

  return async (batch, { FAILED_JOBS }) => {
    if (batch.queue.endsWith('-jobs-failed')) {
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
  const args = await parseArgs(job, message.args)

  try {
    await performJob(job, args)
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
  let job: JobClass
  let args: unknown
  let retries: number

  try {
    job = findJob(classes, body.job)
    retries = retryLimit(job)

    if (attempts > retries + 1) {
      throw new Error(
        `${body.job} used all its attempts without a recorded result.`,
      )
    }

    args = await parseArgs(job, body.args)
  } catch (error) {
    await fail(message, body, asError(error), failedQueue, random)

    return
  }

  try {
    await performJob(job, args)
  } catch (error) {
    if (missingRecord(error)) {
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

function findJob(classes: LoadedClasses, name: string): JobClass {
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

function missingRecord(error: unknown): error is Error {
  return error instanceof Error && error.name === 'RecordNotFound'
}
