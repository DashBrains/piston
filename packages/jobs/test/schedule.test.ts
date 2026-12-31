import { withEnv } from 'cloudflare:workers'
import { expect, test, vi } from 'vitest'
import * as z from 'zod'
import { Job, schedule } from '../src/index.js'
import { type JobMessage, createScheduleHandler } from '../src/worker/index.js'

class CleanJob extends Job {
  override perform(): never {
    throw new Error('The cron handler must only enqueue the job.')
  }
}

class DigestJob extends Job.args({ kind: z.literal('daily') }) {}
class DataJob extends Job.args({ data: z.unknown() }) {}

test('groups matching times and preserves custom cron expressions', () => {
  const groups = schedule((every) => {
    every.minutes(1).run(CleanJob)
    every.minutes(15).run(CleanJob)
    every.hours(1).run(CleanJob)
    every.hours(6).run(CleanJob)
    every.hours(24).run(CleanJob)
    every.day({ at: '06:00' }).run(DigestJob, { kind: 'daily' })
    every.cron('0 6 * * *').run(CleanJob)
    every.cron('0 9 * * mon#2').run(CleanJob)
  })

  expect(groups.map(({ cron }) => cron)).toEqual([
    '* * * * *',
    '*/15 * * * *',
    '0 * * * *',
    '0 */6 * * *',
    '0 0 * * *',
    '0 6 * * *',
    '0 9 * * mon#2',
  ])

  expect(groups[5]?.jobs).toEqual([
    { job: DigestJob, args: { kind: 'daily' } },
    { job: CleanJob, args: {} },
  ])
})

test('rejects unsupported times with a supported example', () => {
  expect(() => schedule((every) => every.minutes(60).run(CleanJob))).toThrow(
    'every.hours(1)',
  )

  expect(() => schedule((every) => every.minutes(45).run(CleanJob))).toThrow(
    'divides 60',
  )

  expect(() => schedule((every) => every.hours(5).run(CleanJob))).toThrow(
    'divides 24',
  )

  expect(() =>
    schedule((every) => {
      // @ts-expect-error Check the runtime safeguard as well as the type.
      every.day({ at: '24:03' }).run(CleanJob)
    }),
  ).toThrow('24-hour HH:MM')

  expect(() =>
    schedule((every) => every.cron('0 9 * *').run(CleanJob)),
  ).toThrow('five cron fields')

  expect(() =>
    schedule((every) => every.cron('0 9 * * mon,2-4').run(CleanJob)),
  ).toThrow('Cloudflare counts Sunday as 1')
})

test('rejects duplicate job arguments regardless of object key order or cron case', () => {
  expect(() =>
    schedule((every) => {
      every.cron('0 9 * * mon').run(DataJob, { data: { x: 1, y: 2 } })
      every.cron('0 9 * * MON').run(DataJob, { data: { y: 2, x: 1 } })
    }),
  ).toThrow('DataJob is scheduled twice with the same arguments')
})

test('enqueues jobs at the matching time and waits for the remaining jobs after a failed send', async () => {
  const failure = new Error('The queue rejected the digest.')
  const lastSend = Promise.withResolvers<void>()
  const finished = vi.fn()

  const send = vi.fn(async (body: JobMessage) => {
    if (body.job === 'DigestJob') throw failure

    await lastSend.promise
  })

  const handler = createScheduleHandler(
    schedule((every) => {
      every.day({ at: '06:00' }).run(DigestJob, { kind: 'daily' })
      every.cron('0 6 * * *').run(CleanJob)
      every.hours(6).run(DataJob, { data: 'other time' })
    }),
  )

  await withEnv({ JOBS: { send } }, async () => {
    const run = handler({ cron: '0 6 * * *' }).finally(finished)
    const result = expect(run).rejects.toBe(failure)

    try {
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
      expect(finished).not.toHaveBeenCalled()
    } finally {
      lastSend.resolve()
      await result
    }
  })

  expect(send.mock.calls).toEqual([
    [{ job: 'DigestJob', args: { kind: 'daily' } }, { contentType: 'json' }],
    [{ job: 'CleanJob', args: {} }, { contentType: 'json' }],
  ])
})

test('logs one line for a cron without jobs', async () => {
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {})

  try {
    const handler = createScheduleHandler(
      schedule((every) => every.hours(1).run(CleanJob)),
    )

    await handler({ cron: '0 3 * * *' })

    expect(log.mock.calls).toEqual([
      ['No jobs in config/schedule.ts match cron "0 3 * * *".'],
    ])
  } finally {
    log.mockRestore()
  }
})
