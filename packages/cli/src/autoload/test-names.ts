import { mkdirSync } from 'node:fs'
import { type AppClasses } from './app-classes.js'
import { globalNames, writeIfChanged } from './generated-files.js'

const helperNames = ['assertInvalid', 'assertRedirect', 'factory', 'request']

const jobHelperNames = [
  'assertEnqueued',
  'assertNotEnqueued',
  'runJobs',
  'runSchedule',
]

const testingEntry = '@pistonjs/cli/testing'

export function namesForTests(
  factories: AppClasses,
  resolve: (file: string) => string,
  jobs: boolean,
): Map<string, string> {
  const helpers = jobs ? [...helperNames, ...jobHelperNames] : helperNames
  const names = new Map(helpers.map((name) => [name, testingEntry]))

  for (const [name, file] of factories) names.set(name, resolve(file))

  return names
}

export function writeTestNames(
  root: string,
  factories: AppClasses,
  jobs: boolean,
): void {
  const folder = `${root}/test/.piston`

  const names = namesForTests(
    factories,
    (file) => `../../${file.replace(/\.ts$/, '.js')}`,
    jobs,
  )

  mkdirSync(folder, { recursive: true })

  writeIfChanged(
    `${folder}/names.ts`,
    [...globalNames(names), '}', ''].join('\n'),
  )
}
