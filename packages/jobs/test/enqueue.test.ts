import { withEnv } from 'cloudflare:workers'
import { expect, test, vi } from 'vitest'
import * as z from 'zod'
import { Job } from '../src/index.js'
import { messageBytes, type JobMessage } from '../src/message.js'

class CleanJob extends Job {
  override perform(): void {}
}

class ParseJob extends Job.args(
  z.object({
    value: z.string().transform((value) => Number(value)),
  }),
) {
  override perform(): void {
    expect(this.args.value).toBe(42)
  }
}

class SaveJob extends Job.args({ value: z.unknown() }) {}

test('now checks and transforms arguments without requiring a queue', async () => {
  await ParseJob.now({ value: '42' })
  await CleanJob.now()

  await expect(ParseJob.now({ value: 42 as never })).rejects.toBeInstanceOf(
    z.ZodError,
  )

  const failure = new Error('original error')
  class FailingJob extends Job {
    override perform(): never {
      throw failure
    }
  }

  await expect(FailingJob.now()).rejects.toBe(failure)
})

test('enqueues the raw input as JSON and converts a delayed send to seconds', async () => {
  const send = vi.fn()

  await withEnv({ JOBS: { send } }, async () => {
    await CleanJob.later()
    await ParseJob.later({ value: '42' })
    await ParseJob.laterIn('1 minute', { value: '42' })
    await CleanJob.laterIn('24 hours')

    await expect(CleanJob.laterIn('25 hours')).rejects.toThrow(
      'Cloudflare Queues 24 hour limit',
    )

    await expect(CleanJob.laterIn('-1 second')).rejects.toThrow('whole number')
  })

  expect(send.mock.calls).toEqual([
    [{ job: 'CleanJob', args: {} }, { contentType: 'json' }],
    [{ job: 'ParseJob', args: { value: '42' } }, { contentType: 'json' }],
    [
      { job: 'ParseJob', args: { value: '42' } },
      { contentType: 'json', delaySeconds: 60 },
    ],
    [
      { job: 'CleanJob', args: {} },
      { contentType: 'json', delaySeconds: 86_400 },
    ],
  ])
})

test('leaves out an optional argument that is undefined', async () => {
  class NoteJob extends Job.args({
    id: z.int(),
    note: z.string().optional(),
  }) {}
  const send = vi.fn()

  await withEnv({ JOBS: { send } }, () =>
    NoteJob.later({ id: 1, note: undefined }),
  )

  expect(send.mock.calls[0]?.[0]).toEqual({ job: 'NoteJob', args: { id: 1 } })
})

test('rejects JSON values that would change before reaching the queue', async () => {
  class Value {
    field = 'sample'
  }
  const send = vi.fn()
  const cycle: { self?: unknown } = {}
  cycle.self = cycle

  await withEnv({ JOBS: { send } }, async () => {
    for (const value of [
      new Date(),
      new Value(),
      { nested: [undefined] },
      { optional: undefined },
      Array(1),
      Number.NaN,
      -0,
      2n,
      cycle,
      { [Symbol('key')]: 1 },
      { toJSON: () => 1 },
    ]) {
      await expect(SaveJob.later({ value: value as never })).rejects.toThrow(
        'SaveJob arguments must round-trip through JSON',
      )
    }
  })

  expect(send).not.toHaveBeenCalled()
})

test('args can only be declared once, including through an inherited schema', () => {
  expect(() =>
    Reflect.apply(Job.args, SaveJob, [{ another: z.string() }]),
  ).toThrow('SaveJob already defines its arguments')
})

test('an empty batch needs no queue and an invalid item prevents every send', async () => {
  await ParseJob.laterAll([])

  const sendBatch = vi.fn()

  await withEnv({ JOBS: { sendBatch } }, async () => {
    await expect(
      ParseJob.laterAll([
        ...Array.from({ length: 100 }, () => ({ value: '42' })),
        { value: false as never },
      ]),
    ).rejects.toBeInstanceOf(z.ZodError)

    await expect(
      SaveJob.laterAll([{ value: 'small' }, { value: 'é'.repeat(64_000) }]),
    ).rejects.toThrow('Cloudflare Queues 128 KB message limit')
  })

  expect(sendBatch).not.toHaveBeenCalled()
})

test('laterAll splits by count and UTF-8 bytes', async () => {
  const sendBatch = vi.fn<(batch: MessageSendRequest<JobMessage>[]) => void>()

  await withEnv({ JOBS: { sendBatch } }, async () => {
    await SaveJob.laterAll(
      Array.from({ length: 101 }, (_, value) => ({ value })),
    )

    await SaveJob.laterAll(
      Array.from({ length: 3 }, () => ({ value: 'é'.repeat(60_000) })),
    )
  })

  const batches = sendBatch.mock.calls.map(([batch]) => batch)
  expect(batches.map((batch) => batch.length)).toEqual([100, 1, 2, 1])

  for (const batch of batches) {
    expect(batch.every(({ contentType }) => contentType === 'json')).toBe(true)

    expect(
      batch.reduce((sum, { body }) => sum + messageBytes(body), 0),
    ).toBeLessThanOrEqual(256_000)
  }
})

test('laterAll reports confirmed jobs when a subsequent batch fails', async () => {
  const failure = new Error('queue unavailable')

  const sendBatch = vi
    .fn()
    .mockResolvedValueOnce(null)
    .mockRejectedValueOnce(failure)

  await withEnv({ JOBS: { sendBatch } }, async () => {
    await expect(
      SaveJob.laterAll(Array.from({ length: 101 }, (_, value) => ({ value }))),
    ).rejects.toMatchObject({
      message:
        'Cloudflare Queues accepted 100 of 101 jobs before a batch failed.',
      cause: failure,
    })
  })
})
