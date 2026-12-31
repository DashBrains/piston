import { mkdirSync } from 'node:fs'
import { type AppClasses } from './app-classes.js'
import { globalNames, writeIfChanged } from './generated-files.js'

const helperNames = ['assertInvalid', 'assertRedirect', 'factory', 'request']
const testingEntry = '@pistonjs/cli/testing'

export function namesForTests(
  factories: AppClasses,
  resolve: (file: string) => string,
): Map<string, string> {
  const names = new Map(helperNames.map((name) => [name, testingEntry]))

  for (const [name, file] of factories) names.set(name, resolve(file))

  return names
}

export function writeTestNames(root: string, factories: AppClasses): void {
  const folder = `${root}/test/.piston`

  const names = namesForTests(
    factories,
    (file) => `../../${file.replace(/\.ts$/, '.js')}`,
  )

  mkdirSync(folder, { recursive: true })

  writeIfChanged(
    `${folder}/names.ts`,
    [...globalNames(names), '}', ''].join('\n'),
  )
}
