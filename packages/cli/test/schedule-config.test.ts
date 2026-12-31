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

  return readSchedule(root, { mode })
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
    readSchedule(root, {
      mode: 'development',
      resolve: { alias: { '~': root } },
    }),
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

test('needs the jobs package only when the file exists', async () => {
  writeFileSync(path.join(root, 'package.json'), '{}')

  await expect(
    readSchedule(root, { mode: 'development' }),
  ).resolves.toBeUndefined()

  await expect(read('export default schedule(() => {})')).rejects.toThrow(
    'config/schedule.ts requires @pistonjs/jobs in package.json dependencies',
  )
})

test.each([
  [
    'export default schedule((every) => every.minutes(60).run(WorkerJob))',
    'every.hours(1)',
  ],
  [
    'export default schedule((every) => every.hours(6).run(MissingJob))',
    'MissingJob is not defined',
  ],
  ['export const jobs = []', 'Write export default schedule((every) =>'],
  ['export default schedule((every) => {', 'config/schedule.ts'],
])('refuses %s at build time', async (source, message) => {
  const reading = read(source)

  await expect(reading).rejects.toThrow('config/schedule.ts:')
  await expect(reading).rejects.toThrow(message)
})
