import { mkdirSync } from 'node:fs'
import { type AppClasses } from './app-classes.js'
import { writeIfChanged } from './generated-files.js'
import { globalNames } from './names-file.js'

const helperNames = [
  'assertInvalid',
  'assertRedirect',
  'factory',
  'request',
  'sampleFile',
]

const jobHelperNames = [
  'assertEnqueued',
  'assertNotEnqueued',
  'runJobs',
  'runSchedule',
]

const objectHelperNames = ['runInObject', 'runTimers']

const testingEntry = '@pistonjs/cli/testing'

export interface TestNameFeatures {
  readonly jobs: boolean
  readonly objects: boolean
}

export function namesForTests(
  factories: AppClasses,
  resolve: (file: string) => string,
  { jobs, objects }: TestNameFeatures,
): Map<string, string> {
  const helpers = [
    ...helperNames,
    ...(jobs ? jobHelperNames : []),
    ...(objects ? objectHelperNames : []),
  ]

  const names = new Map(helpers.map((name) => [name, testingEntry]))

  for (const [name, file] of factories) names.set(name, resolve(file))

  return names
}

export function writeTestNames(
  root: string,
  factories: AppClasses,
  features: TestNameFeatures,
): void {
  const folder = `${root}/test/.piston`

  const names = namesForTests(
    factories,
    (file) => `../../${file.replace(/\.ts$/, '.js')}`,
    features,
  )

  mkdirSync(folder, { recursive: true })

  writeIfChanged(
    `${folder}/names.ts`,
    [...globalNames(names), '}', ''].join('\n'),
  )
}
