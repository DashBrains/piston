import { expect, test } from 'vitest'

test('runs the scheduled handler and records only the jobs for its cron', async () => {
  await runSchedule('0 6 * * *')

  assertEnqueued(WriteJob, { id: 40 })
  assertEnqueued(WriteJob, { id: 41 })
  assertNotEnqueued(WriteJob, { id: 42 })
  await expect((await request.get('/jobs')).json()).resolves.toEqual([])

  await runJobs()

  await expect((await request.get('/jobs')).json()).resolves.toEqual([
    { job_id: 40, completed: 1 },
    { job_id: 41, completed: 1 },
  ])
})

test('lists known crons when runSchedule is given an unknown cron', async () => {
  await expect(runSchedule('0 1 * * *')).rejects.toThrow(
    'Known crons: 0 6 * * *, 0 9 * * mon.',
  )

  assertNotEnqueued(WriteJob)
})

test('matches the same cron spellings as the Worker handler', async () => {
  await runSchedule('0 9 * * MON')

  assertEnqueued(WriteJob, { id: 42 })
})
