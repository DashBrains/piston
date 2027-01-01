import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { planDailyJob } from '../../src/generators/schedule-file.js'

let root = ''

beforeEach(() => {
  root = mkdtempSync(
    path.join(import.meta.dirname, '../fixtures/copy-schedule-'),
  )

  mkdirSync(path.join(root, 'config'))
})

afterEach(() => {
  rmSync(root, { recursive: true })
})

function plan(source: string): ReturnType<typeof planDailyJob> {
  writeFileSync(path.join(root, 'config/schedule.ts'), source)

  return planDailyJob(root, 'CleanUpFilesJob')
}

test.each([
  'export default schedule((interval) => {\n  interval.hours(4).run(CleanUpFilesJob)\n})\n',
  'export default schedule((interval) => interval.hours(4).run(CleanUpFilesJob))\n',
])('keeps the existing interval of %s', async (source) => {
  expect(await plan(source)).toEqual({
    file: {
      path: 'config/schedule.ts',
      content: source,
      edit: { verb: 'update', previous: source },
    },
  })
})

test.each([
  'export default schedule((interval) => { if (enabled) interval.hours(4).run(CleanUpFilesJob) })',
  'export default schedule((interval) => { other.hours(4).run(CleanUpFilesJob) })',
  'export default schedule((interval) => { interval.run(CleanUpFilesJob) })',
  'export default schedule((interval) => { wrap(interval.hours(4).run(CleanUpFilesJob)) })',
  'export default schedule((interval) => { const draw = () => interval.hours(4).run(CleanUpFilesJob) })',
  'const job = CleanUpFilesJob\nexport default schedule((interval) => { interval.hours(4).run(job) })',
  'export default schedule((interval) => {\n  // interval.hours(4).run(CleanUpFilesJob)\n})',
])(
  'prints a manual line when the job appears outside a top-level schedule chain in %s',
  async (source) => {
    expect(await plan(source)).toEqual({
      warning:
        "Add interval.day({ at: '03:00' }).run(CleanUpFilesJob) to config/schedule.ts.",
    })
  },
)
