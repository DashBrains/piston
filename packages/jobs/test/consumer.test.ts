import { inspect } from 'node:util'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import * as z from 'zod'
import { Job } from '../src/index.js'
import { messageBytes } from '../src/message.js'
import {
  type FailedJobMessage,
  type JobFailure,
  connectJobObjects,
  createJobConsumer,
  runObjectJob,
  runQueuedJob,
} from '../src/worker/index.js'

const perform = vi.fn<(value: number) => Promise<void>>()
const log = vi.fn()

class RunJob extends Job.args({ value: z.string().transform(Number) }) {
  static override retries = 8

  override async perform(): Promise<void> {
    await perform(this.args.value)
  }
}

class NeverJob extends Job.args({ secret: z.string() }) {
  static override retries = 0

  override perform(): never {
    const error = new Error('é'.repeat(20_000))
    error.stack = '😀'.repeat(50_000)
    throw error
  }
}

class OtherClass {}

const failedQueueName = 'test-failures'

const consume = createJobConsumer(
  { RunJob, OtherClass, NeverJob },
  failedQueueName,
  () => 0.5,
)

function message(job: string, args: unknown, attempts = 1) {
  return {
    id: job.slice(0, 32),
    timestamp: new Date(),
    attempts,
    body: { job, args },
    ack: vi.fn<() => void>(),
    retry: vi.fn<(options?: QueueRetryOptions) => void>(),
  }
}

function batch(...messages: Message[]): MessageBatch {
  return {
    messages,
    queue: 'test-jobs',
    metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
    retryAll: vi.fn(),
    ackAll: vi.fn(),
  }
}

function failedQueue() {
  return {
    send: vi
      .fn<Pick<Queue<FailedJobMessage>, 'send'>['send']>()
      .mockResolvedValue({
        metadata: { metrics: { backlogCount: 1, backlogBytes: 100 } },
      }),
  }
}

beforeEach(() => {
  perform.mockReset()
  log.mockClear()
  vi.spyOn(console, 'error').mockImplementation(log)
})

afterEach(() => {
  vi.restoreAllMocks()
})

test('runs the jobs concurrently and retries only the one that throws', async () => {
  const first = message('RunJob', { value: '10' })
  const second = message('RunJob', { value: '20' }, 3)
  const done = Promise.withResolvers<void>()
  const error = new Error('later')

  perform.mockImplementation(async (value) => {
    if (value === 10) return done.promise

    done.resolve()
    throw error
  })

  const failed = failedQueue()
  await consume(batch(first, second), { FAILED_JOBS: failed })

  expect(first.ack).toHaveBeenCalledOnce()
  expect(second.ack).not.toHaveBeenCalled()
  expect(second.retry).toHaveBeenCalledWith({ delaySeconds: 89 })
  expect(failed.send).not.toHaveBeenCalled()

  expect(log).toHaveBeenCalledWith(
    'Job RunJob, attempt 3: retrying in 89 seconds.',
    error,
  )
})

test('drops a missing record and allows 16 retries', async () => {
  const missing = message('RunJob', { value: '10' })
  const late = message('RunJob', { value: '20' }, 16)
  const failed = failedQueue()

  class LongJob extends RunJob {
    static override retries = 16
  }
  late.body.job = 'LongJob'

  const recordError = Object.assign(new Error('gone'), {
    name: 'RecordNotFound',
  })

  perform
    .mockRejectedValueOnce(recordError)
    .mockRejectedValueOnce(new Error('later'))

  await createJobConsumer(
    { RunJob, LongJob },
    failedQueueName,
    () => 0.99,
  )(batch(missing, late), { FAILED_JOBS: failed })

  expect(missing.ack).toHaveBeenCalledOnce()
  expect(missing.retry).not.toHaveBeenCalled()
  expect(late.retry).toHaveBeenCalledWith({ delaySeconds: 75_270 })
  expect(failed.send).not.toHaveBeenCalled()
})

test('sends unknown, invalid and over-limit jobs straight to the failed queue', async () => {
  const messages = [
    message('MissingJob', {}),
    message('OtherClass', {}),
    message('RunJob', { value: false }),
    message('RunJob', { value: '42' }, 10),
  ]

  const failed = failedQueue()
  await consume(batch(...messages), { FAILED_JOBS: failed })

  expect(perform).not.toHaveBeenCalled()

  for (const item of messages) {
    expect(failed.send).toHaveBeenCalledWith(
      expect.objectContaining({
        ...item.body,
        messageId: item.id,
        attempts: item.attempts,
        failedAt: expect.any(String),
        error: expect.objectContaining({
          name: expect.any(String),
          message: expect.any(String),
          stack: expect.any(String),
        }),
      }),
      { contentType: 'json' },
    )

    expect(item.ack).toHaveBeenCalledOnce()
    expect(item.retry).not.toHaveBeenCalled()
  }
})

test('shortens large failure details and waits for the failed queue before acknowledging', async () => {
  const item = message('NeverJob', { secret: 'ü'.repeat(63_000) })
  const sent = Promise.withResolvers<QueueSendResponse>()
  const failed = failedQueue()
  failed.send.mockReturnValueOnce(sent.promise)

  const running = consume(batch(item), { FAILED_JOBS: failed })
  await vi.waitFor(() => expect(failed.send).toHaveBeenCalledOnce())
  expect(item.ack).not.toHaveBeenCalled()

  const [record] = failed.send.mock.calls[0] ?? []

  expect(record).toMatchObject({
    ...item.body,
    error: { name: 'Error', stack: '' },
  })

  if (record === undefined) throw new Error('No failure record was sent.')

  expect(record.error.message.length).toBeLessThan(20_000)
  expect(messageBytes(record)).toBeLessThanOrEqual(128_000)
  expect(log).not.toHaveBeenCalled()

  sent.resolve({
    metadata: { metrics: { backlogCount: 1, backlogBytes: 100 } },
  })

  await running
  expect(item.ack).toHaveBeenCalledOnce()
})

test('retries a message when the failed queue send rejects', async () => {
  const item = message('RunJob', { value: '10' }, 9)
  const failed = failedQueue()
  failed.send.mockRejectedValueOnce(new Error('queue unavailable'))
  perform.mockRejectedValueOnce(new Error('job failed'))

  await consume(batch(item), { FAILED_JOBS: failed })

  expect(item.ack).not.toHaveBeenCalled()
  expect(item.retry).toHaveBeenCalledOnce()
  expect(log).toHaveBeenCalledOnce()
})

test('keeps a record when the arguments leave no room for the failure', async () => {
  const item = message('MissingJob', { secret: 'x'.repeat(127_800) })
  const failed = failedQueue()

  await consume(batch(item), { FAILED_JOBS: failed })

  expect(failed.send.mock.calls[0]?.[0]).toMatchObject({
    job: 'MissingJob',
    args: null,
    error: { message: expect.stringContaining('128 KB') },
  })

  expect(item.ack).toHaveBeenCalledOnce()
  expect(item.retry).not.toHaveBeenCalled()
})

test('never logs the arguments', async () => {
  perform.mockRejectedValue(new Error('job failed'))

  await consume(
    batch(
      message('RunJob', { value: 'private-value' }),
      message('RunJob', { value: 'private-value' }, 9),
      message('RunJob', { value: ['private-value'] }),
      message('MissingJob', { value: 'private-value' }),
    ),
    { FAILED_JOBS: failedQueue() },
  )

  expect(log).toHaveBeenCalledTimes(4)
  expect(inspect(log.mock.calls)).not.toContain('private-value')
})

test('waits at most 24 hours when the failed queue keeps rejecting', async () => {
  const item = message('RunJob', { value: '10' }, 40)
  const failed = failedQueue()
  failed.send.mockRejectedValueOnce(new Error('queue unavailable'))

  await consume(batch(item), { FAILED_JOBS: failed })

  expect(item.retry).toHaveBeenCalledWith({ delaySeconds: 86_400 })
})

test('keeps the body of a message that is not a job', async () => {
  const body = { event: 'created', id: 4 }
  const item = { ...message('unused', null), body }
  const failed = failedQueue()

  await consume(batch(item), { FAILED_JOBS: failed })

  expect(failed.send.mock.calls[0]?.[0]).toMatchObject({
    job: '<unknown>',
    args: body,
  })
})

test('runs a queued job whose arguments were removed since', async () => {
  const run = vi.fn()

  class PlainJob extends Job {
    override perform(): void {
      run()
    }
  }

  const item = message('PlainJob', { feedId: 1 })
  const failed = failedQueue()

  await createJobConsumer({ PlainJob }, failedQueueName)(batch(item), {
    FAILED_JOBS: failed,
  })

  expect(run).toHaveBeenCalledOnce()
  expect(failed.send).not.toHaveBeenCalled()
})

test('shortens a job name that fills the whole message', async () => {
  const item = message('x'.repeat(127_800), {})
  const failed = failedQueue()

  await consume(batch(item), { FAILED_JOBS: failed })

  const [record] = failed.send.mock.calls[0] ?? []

  if (record === undefined) throw new Error('No failure record was sent.')

  expect(messageBytes(record)).toBeLessThanOrEqual(128_000)
  expect(item.ack).toHaveBeenCalledOnce()
})

function failedMessage(
  id: string,
  body: unknown,
  attempts = 1,
  timestamp = new Date('2026-01-01T12:00:00.000Z'),
) {
  return {
    id,
    timestamp,
    attempts,
    body,
    ack: vi.fn<() => void>(),
    retry: vi.fn<(options?: QueueRetryOptions) => void>(),
  }
}

function failedBatch(...messages: Message[]): MessageBatch {
  return {
    ...batch(...messages),
    queue: failedQueueName,
  }
}

test('rejects a FailedJob class without a static record method', () => {
  class FailedJob {}

  expect(() => createJobConsumer({ FailedJob }, failedQueueName)).toThrow(
    'FailedJob must define a static record(failure) method.',
  )
})

test('records failures from Piston, Cloudflare dead-letter delivery and non-job messages', async () => {
  const record = vi.fn<(failure: JobFailure) => Promise<void>>()

  class FailedJob {
    static record = record
  }

  const consumer = createJobConsumer(
    { RunJob, FailedJob },
    failedQueueName,
    () => 0.5,
  )

  const timestamp = new Date('2026-01-02T03:04:05.000Z')

  const recorded = failedMessage(
    'msg-1',
    {
      messageId: 'job-1',
      job: 'RunJob',
      args: { value: '10' },
      error: { name: 'RangeError', message: 'too large', stack: '' },
      attempts: 6,
      failedAt: '2026-01-02T00:00:00.000Z',
    },
    1,
    timestamp,
  )

  const deadLetter = failedMessage(
    'msg-2',
    { job: 'RunJob', args: { value: '20' } },
    1,
    timestamp,
  )

  const foreign = failedMessage('msg-3', { event: 'created' }, 1, timestamp)
  const unserializable = failedMessage('msg-4', new Date(), 1, timestamp)

  await consumer(failedBatch(recorded, deadLetter, foreign, unserializable), {
    FAILED_JOBS: failedQueue(),
  })

  expect(record.mock.calls.map(([failure]) => failure)).toEqual([
    {
      messageId: 'job-1',
      job: 'RunJob',
      args: { value: '10' },
      error: { name: 'RangeError', message: 'too large', stack: null },
      attempts: 6,
      failedAt: new Date('2026-01-02T00:00:00.000Z'),
    },
    {
      messageId: 'msg-2',
      job: 'RunJob',
      args: { value: '20' },
      error: {
        name: 'Error',
        message:
          'Cloudflare Queues moved this job to the failed queue without an error record.',
        stack: null,
      },
      attempts: 0,
      failedAt: timestamp,
    },
    {
      messageId: 'msg-3',
      job: '<unknown>',
      args: { event: 'created' },
      error: {
        name: 'Error',
        message: 'The failed queue message is not a Piston job.',
        stack: null,
      },
      attempts: 0,
      failedAt: timestamp,
    },
    {
      messageId: 'msg-4',
      job: '<unknown>',
      args: null,
      error: {
        name: 'Error',
        message: 'The failed queue message is not a Piston job.',
        stack: null,
      },
      attempts: 0,
      failedAt: timestamp,
    },
  ])

  for (const item of [recorded, deadLetter, foreign, unserializable]) {
    expect(item.ack).toHaveBeenCalledOnce()
    expect(item.retry).not.toHaveBeenCalled()
  }
})

test('retries with job waits and logs without arguments when FailedJob.record throws', async () => {
  const error = new Error('database busy')

  class FailedJob {
    static record(): never {
      throw error
    }
  }

  const consumer = createJobConsumer({ FailedJob }, failedQueueName, () => 0.5)

  const item = failedMessage(
    'msg-retry',
    {
      messageId: 'job-1',
      job: 'RunJob',
      args: { secret: 'private-token' },
      error: { name: 'Error', message: 'boom', stack: 'Error: boom' },
      attempts: 6,
      failedAt: '2026-01-02T00:00:00.000Z',
    },
    3,
  )

  await consumer(failedBatch(item), { FAILED_JOBS: failedQueue() })

  expect(item.ack).not.toHaveBeenCalled()
  expect(item.retry).toHaveBeenCalledWith({ delaySeconds: 89 })

  expect(log).toHaveBeenCalledWith(
    'Job RunJob, attempt 3: could not record failure, retrying in 89 seconds.',
    error,
  )

  expect(inspect(log.mock.calls)).not.toContain('private-token')
})

test('throws when a failed queue batch arrives without FailedJob loaded', async () => {
  await expect(
    consume(failedBatch(failedMessage('msg-1', {})), {
      FAILED_JOBS: failedQueue(),
    }),
  ).rejects.toThrow('No FailedJob class is loaded.')
})

test('checks the arguments of an object job in the object and fails it at once', async () => {
  const classes = { ReadsObjectJob: undefined as unknown }

  const dispatch = vi.fn((_name: string, job: string, args: unknown) =>
    runObjectJob(classes, job, args),
  )

  connectJobObjects({ current: () => undefined, runnerFor: () => dispatch })

  class ReadsObjectJob extends Job.args({
    id: z.number().transform((): string => {
      throw new Error('This model is stored in an object.')
    }),
  }) {
    override perform(): void {}
  }

  classes.ReadsObjectJob = ReadsObjectJob

  try {
    const failed = failedQueue()

    const item = {
      ...message('ReadsObjectJob', { id: 7 }),
      body: {
        job: 'ReadsObjectJob',
        args: { id: 7 },
        object: { class: 'Store', name: 'acme' },
      },
    }

    const consumer = createJobConsumer(
      { ReadsObjectJob },
      failedQueueName,
      () => 0.5,
    )

    await consumer(batch(item), { FAILED_JOBS: failed })

    expect(dispatch).toHaveBeenCalledWith('acme', 'ReadsObjectJob', { id: 7 })
    expect(item.retry).not.toHaveBeenCalled()
    expect(item.ack).toHaveBeenCalledOnce()

    expect(failed.send).toHaveBeenCalledWith(
      expect.objectContaining({
        object: { class: 'Store', name: 'acme' },
        error: expect.objectContaining({
          message: 'This model is stored in an object.',
        }),
      }),
      { contentType: 'json' },
    )
  } finally {
    connectJobObjects({
      current: () => undefined,
      runnerFor: () => undefined,
    })
  }
})

test('dispatches object jobs, preserves object in failures, drops missing objects, and rejects unknown classes', async () => {
  const dispatch =
    vi.fn<(name: string, job: string, args: unknown) => Promise<undefined>>()

  connectJobObjects({
    current: () => undefined,
    runnerFor: (className) => (className === 'Store' ? dispatch : undefined),
  })

  try {
    const record = vi.fn<(failure: JobFailure) => Promise<void>>()

    class FailedJob {
      static record = record
    }

    const consumer = createJobConsumer(
      { RunJob, OtherClass, FailedJob },
      failedQueueName,
      () => 0.5,
    )

    const okItem = {
      ...message('RunJob', { value: '7' }),
      body: {
        job: 'RunJob',
        args: { value: '7' },
        object: { class: 'Store', name: 'acme' },
      },
    }

    const missingObjectItem = {
      ...message('RunJob', { value: '8' }),
      body: {
        job: 'RunJob',
        args: { value: '8' },
        object: { class: 'Store', name: 'deleted-store' },
      },
    }

    const retryItem = {
      ...message('RunJob', { value: '9' }, 9),
      body: {
        job: 'RunJob',
        args: { value: '9' },
        object: { class: 'Store', name: 'acme' },
      },
    }

    const unknownClassItem = {
      ...message('RunJob', { value: '10' }),
      body: {
        job: 'RunJob',
        args: { value: '10' },
        object: { class: 'OtherClass', name: 'acme' },
      },
    }

    const missingRecordError = Object.assign(new Error('Store gone'), {
      name: 'RecordNotFound',
    })

    dispatch
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(missingRecordError)
      .mockRejectedValueOnce(new Error('inside crash'))

    const failed = failedQueue()

    await consumer(
      batch(okItem, missingObjectItem, retryItem, unknownClassItem),
      { FAILED_JOBS: failed },
    )

    expect(dispatch).toHaveBeenCalledTimes(3)

    expect(dispatch).toHaveBeenNthCalledWith(1, 'acme', 'RunJob', {
      value: '7',
    })

    expect(okItem.ack).toHaveBeenCalledOnce()
    expect(missingObjectItem.ack).toHaveBeenCalledOnce()
    expect(missingObjectItem.retry).not.toHaveBeenCalled()

    expect(failed.send).toHaveBeenCalledTimes(2)

    expect(failed.send).toHaveBeenCalledWith(
      expect.objectContaining({
        job: 'RunJob',
        args: { value: '9' },
        object: { class: 'Store', name: 'acme' },
        error: expect.objectContaining({ message: 'inside crash' }),
      }),
      { contentType: 'json' },
    )

    expect(failed.send).toHaveBeenCalledWith(
      expect.objectContaining({
        job: 'RunJob',
        args: { value: '10' },
        object: { class: 'OtherClass', name: 'acme' },
        error: expect.objectContaining({
          message: 'No Durable Object class named OtherClass is loaded.',
        }),
      }),
      { contentType: 'json' },
    )

    // FailedJob.record receives the object field for both Piston failures and dead letters.
    const recordedMsg = failed.send.mock.calls.find(
      ([entry]) => entry.object?.class === 'Store',
    )?.[0]

    await consumer(
      failedBatch(
        failedMessage('f-1', recordedMsg),
        failedMessage('f-2', {
          job: 'RunJob',
          args: { value: '1' },
          object: { class: 'Store', name: 'beta' },
        }),
      ),
      { FAILED_JOBS: failed },
    )

    expect(record).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        job: 'RunJob',
        object: { class: 'Store', name: 'acme' },
      }),
    )

    expect(record).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        job: 'RunJob',
        object: { class: 'Store', name: 'beta' },
      }),
    )

    // runQueuedJob dispatches to the object and drops RecordNotFound.
    dispatch.mockRejectedValueOnce(missingRecordError)

    await runQueuedJob(
      { RunJob },
      {
        job: 'RunJob',
        args: { value: '5' },
        object: { class: 'Store', name: 'gone' },
      },
    )

    expect(dispatch).toHaveBeenCalledTimes(4)
  } finally {
    connectJobObjects({ current: () => undefined, runnerFor: () => undefined })
  }
})

test('a consumer without the failed queue name refuses every message', async () => {
  const unnamed = createJobConsumer({ RunJob }, undefined)
  const sent = message('RunJob', { value: '1' })

  await expect(
    unnamed(batch(sent), { FAILED_JOBS: { send: vi.fn<() => never>() } }),
  ).rejects.toThrow('This Worker does not know its failed queue.')

  expect(perform).not.toHaveBeenCalled()
  expect(sent.ack).not.toHaveBeenCalled()
})
