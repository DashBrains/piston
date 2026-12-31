import { withEnv } from 'cloudflare:workers'
import { expect, test, vi } from 'vitest'
import * as z from 'zod'
import { Job, enqueueJob } from '../src/index.js'
import { messageBytes, type JobMessage } from '../src/message.js'
import { connectJobObjects } from '../src/object-context.js'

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

test('enqueueJob sends a job by name with JSON and size checks', async () => {
  const send = vi.fn()

  await withEnv({ JOBS: { send } }, async () => {
    await enqueueJob({
      job: 'UnloadedJob',
      args: { id: 1, optional: undefined },
    })

    await enqueueJob({ job: 'EmptyArgsJob', args: null })

    await expect(enqueueJob({ job: '   ', args: {} })).rejects.toThrow(
      'job name cannot be empty',
    )

    await expect(
      enqueueJob({ job: 'UnloadedJob', args: { at: new Date() } }),
    ).rejects.toThrow('UnloadedJob arguments must round-trip through JSON')

    await expect(
      enqueueJob({ job: 'UnloadedJob', args: undefined }),
    ).rejects.toThrow('UnloadedJob arguments must round-trip through JSON')

    await expect(
      enqueueJob({ job: 'UnloadedJob', args: { text: 'é'.repeat(64_000) } }),
    ).rejects.toThrow('Cloudflare Queues 128 KB message limit')
  })

  expect(send.mock.calls).toEqual([
    [{ job: 'UnloadedJob', args: { id: 1 } }, { contentType: 'json' }],
    [{ job: 'EmptyArgsJob', args: null }, { contentType: 'json' }],
  ])
})

test('reports missing JOBS binding without mentioning seeds', async () => {
  await expect(CleanJob.later()).rejects.toThrow(
    'There is no queue binding named JOBS here. In a Worker, add piston() to vite.config.ts or pistonTest() to vitest.config.ts.',
  )
})

test('carries the current or explicit object in queued messages and validates it', async () => {
  const send = vi.fn()
  const sendBatch = vi.fn()

  connectJobObjects({
    current: () => ({ class: 'Store', name: 'acme' }),
    runnerFor: () => undefined,
  })

  try {
    await withEnv({ JOBS: { send, sendBatch } }, async () => {
      await ParseJob.later({ value: '1' })
      await ParseJob.laterIn('1 minute', { value: '2' })
      await ParseJob.laterAll([{ value: '3' }])
      await enqueueJob({ job: 'CustomJob', args: { ok: true } })
      await enqueueJob({ job: 'OutsideJob', args: {}, object: null })

      await enqueueJob({
        job: 'ExplicitJob',
        args: { id: 9 },
        object: { class: 'Outlet', name: 'west' },
      })

      await expect(
        enqueueJob({
          job: 'BadJob',
          args: {},
          object: { class: ' ', name: 'acme' },
        }),
      ).rejects.toThrow('non-empty class name and object name')

      await expect(
        SaveJob.later({ value: 'x'.repeat(127_800) }),
      ).rejects.toThrow('Cloudflare Queues 128 KB message limit')
    })
  } finally {
    connectJobObjects({ current: () => undefined, runnerFor: () => undefined })
  }

  expect(send.mock.calls).toEqual([
    [
      {
        job: 'ParseJob',
        args: { value: '1' },
        object: { class: 'Store', name: 'acme' },
      },
      { contentType: 'json' },
    ],
    [
      {
        job: 'ParseJob',
        args: { value: '2' },
        object: { class: 'Store', name: 'acme' },
      },
      { contentType: 'json', delaySeconds: 60 },
    ],
    [
      {
        job: 'CustomJob',
        args: { ok: true },
        object: { class: 'Store', name: 'acme' },
      },
      { contentType: 'json' },
    ],
    [{ job: 'OutsideJob', args: {} }, { contentType: 'json' }],
    [
      {
        job: 'ExplicitJob',
        args: { id: 9 },
        object: { class: 'Outlet', name: 'west' },
      },
      { contentType: 'json' },
    ],
  ])

  expect(sendBatch.mock.calls).toEqual([
    [
      [
        {
          body: {
            job: 'ParseJob',
            args: { value: '3' },
            object: { class: 'Store', name: 'acme' },
          },
          contentType: 'json',
        },
      ],
    ],
  ])
})
