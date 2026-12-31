import * as jobs from '@pistonjs/jobs'
import { expect, test } from 'vitest'
import { namesByPackage } from '../../../../src/autoload/piston-names.js'

test('every public job value is autoloaded', () => {
  expect([...(namesByPackage['@pistonjs/jobs'] ?? [])].sort()).toEqual(
    Object.keys(jobs).sort(),
  )
})

test('records a request, then runs queued jobs and their children in order', async () => {
  assertNotEnqueued(WriteJob)
  expect((await request.post('/jobs/1')).status).toBe(202)
  await WriteJob.laterAll([{ id: 2 }, { id: 3 }])
  assertEnqueued(WriteJob, { follow: true, id: 1 })
  assertNotEnqueued(WriteJob, { id: 11 })
  await expect((await request.get('/jobs')).json()).resolves.toEqual([])

  await runJobs()
  await runJobs()

  assertEnqueued(WriteJob, { id: 11 })

  await expect((await request.get('/jobs')).json()).resolves.toEqual([
    { job_id: 1, completed: 1 },
    { job_id: 2, completed: 1 },
    { job_id: 3, completed: 1 },
    { job_id: 11, completed: 1 },
  ])
})

test('starts each test with empty recorded jobs and lists jobs on assertion failure', async () => {
  assertNotEnqueued(WriteJob)
  await WriteJob.later({ id: 4 })

  expect(() => assertEnqueued(LoopJob)).toThrow(
    'Enqueued jobs: WriteJob {"id":4}',
  )

  expect(() => assertNotEnqueued(WriteJob)).toThrow(
    'Enqueued jobs: WriteJob {"id":4}',
  )
})

test('drops RecordNotFound and preserves another job’s error stack', async () => {
  await WriteJob.laterAll([
    { id: 1, fail: 'missing' },
    { id: 2, fail: 'always' },
  ])

  let failure: unknown

  try {
    await runJobs()
  } catch (error) {
    failure = error
  }

  expect(failure).toBeInstanceOf(Error)
  expect((failure as Error).stack).toContain('The write failed.')
  expect((failure as Error).stack).toContain('write_job.ts')
})

test('stops when jobs keep enqueueing themselves', async () => {
  await LoopJob.later()
  await expect(runJobs()).rejects.toThrow('runJobs() reached 1000 jobs')
})
