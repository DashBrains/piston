import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { readSchedule, scheduleFile } from '../src/schedules/read.js'

let root: string

beforeEach(() => {
  root = mkdtempSync(path.join(import.meta.dirname, 'fixtures/copy-schedule-'))
  mkdirSync(path.join(root, 'config'))
  mkdirSync(path.join(root, 'app/jobs'), { recursive: true })
  mkdirSync(path.join(root, 'lib'))

  writeFileSync(
    path.join(root, 'package.json'),
    '{ "dependencies": { "@pistonjs/jobs": "*" } }',
  )

  writeFileSync(
    path.join(root, 'app/jobs/worker_job.ts'),
    'throw new Error("The build loaded a job module.")',
  )

  writeFileSync(
    path.join(root, 'lib/times.ts'),
    "export const nightly = '02:30' as const",
  )
})

afterEach(() => rmSync(root, { recursive: true }))

function read(source: string, mode = 'development') {
  writeFileSync(path.join(root, scheduleFile), source)

  return readSchedule(root, mode)
}

test('runs the file with imported and autoloaded names but without job modules', async () => {
  const result = await read(`
    import { schedule as draw } from '@pistonjs/jobs'
    import { WorkerJob as Work } from '../app/jobs/worker_job.js'
    import { nightly } from '../lib/times.js'

    export default draw((every) => {
      every.minutes(15).run(Work, { nested: [-2, { key: 'text' }] })
      every.cron('*/15 * * * *').run(WorkerJob, { nested: [0] })

      for (const kind of ['daily', 'weekly']) {
        every.day({ at: nightly }).run(WorkerJob, { kind })
      }
    })
  `)

  expect(result).toMatchObject({ crons: ['*/15 * * * *', '30 2 * * *'] })
  expect(result?.files).toContain(path.join(root, 'lib/times.ts'))
})

test('follows the aliases of vite.config.ts', async () => {
  writeFileSync(
    path.join(root, scheduleFile),
    `import { WorkerJob } from '~/app/jobs/worker_job.js'
    export default schedule((every) => every.hours(1).run(WorkerJob))`,
  )

  await expect(
    readSchedule(root, 'development', { resolve: { alias: { '~': root } } }),
  ).resolves.toMatchObject({ crons: ['0 * * * *'] })
})

test('reads the file with the mode of the build', async () => {
  const source = `export default schedule((every) => {
    if (import.meta.env.MODE === 'staging') every.hours(1).run(WorkerJob)
  })`

  await expect(read(source)).resolves.toMatchObject({ crons: [] })

  await expect(read(source, 'staging')).resolves.toMatchObject({
    crons: ['0 * * * *'],
  })
})

test('uses the environment files and constants of the build', async () => {
  writeFileSync(path.join(root, '.env.staging'), 'VITE_REPORTS=on')

  writeFileSync(
    path.join(root, scheduleFile),
    `export default schedule((every) => {
      if (import.meta.env.VITE_REPORTS === 'on') every.hours(1).run(WorkerJob)
      if (__NIGHTLY__) every.hours(24).run(WorkerJob)
    })`,
  )

  const define = { __NIGHTLY__: 'true' }

  await expect(
    readSchedule(root, 'staging', { define }),
  ).resolves.toMatchObject({ crons: ['0 * * * *', '0 0 * * *'] })

  await expect(
    readSchedule(root, 'development', { define }),
  ).resolves.toMatchObject({ crons: ['0 0 * * *'] })
})

test('autoloads names in a helper under config/', async () => {
  writeFileSync(
    path.join(root, 'config/nightly_jobs.ts'),
    'export const nightlyJobs = [WorkerJob]',
  )

  await expect(
    read(`import { nightlyJobs } from './nightly_jobs.js'
    export default schedule((every) => {
      for (const job of nightlyJobs) every.hours(24).run(job)
    })`),
  ).resolves.toMatchObject({ crons: ['0 0 * * *'] })
})

test('needs the jobs package only when the file exists', async () => {
  writeFileSync(path.join(root, 'package.json'), '{}')

  await expect(readSchedule(root, 'development')).resolves.toBeUndefined()

  await expect(read('export default schedule(() => {})')).rejects.toThrow(
    'config/schedule.ts requires @pistonjs/jobs in package.json dependencies',
  )
})

test.each([
  [
    'export default schedule((every) => {\n  every.minutes(60).run(WorkerJob)\n})',
    'config/schedule.ts: Use every.hours(1)',
  ],
  [
    '\nexport default schedule((every) => every.hours(6).run(MissingJob))',
    'config/schedule.ts: MissingJob is not defined',
  ],
  ['export const jobs = []', 'Write export default schedule((every) =>'],
  ["export default ['0 6 * * *']", 'Write export default schedule((every) =>'],
  ['export default schedule((every) => {', 'config/schedule.ts:1:'],
  [
    "import WorkerJob from '../app/jobs/worker_job.js'; export default schedule((every) => every.hours(1).run(WorkerJob))",
    'Import only { WorkerJob } from ../app/jobs/worker_job.js',
  ],
  [
    "import { hours } from '../app/jobs/worker_job.js'; export default schedule((every) => every.hours(hours).run(WorkerJob))",
    'keep shared values in another folder',
  ],
  [
    "import { Job } from '@pistonjs/jobs'; export default schedule((every) => every.hours(1).run(Job))",
    'Import only { schedule } from @pistonjs/jobs',
  ],
  [
    "import { env } from 'cloudflare:workers'; export default schedule((every) => every.hours(env.HOURS).run(WorkerJob))",
    'cannot import a package or file that needs a Worker',
  ],
])('refuses %j at build time', async (source, message) => {
  await expect(read(source)).rejects.toThrow(message)
})
