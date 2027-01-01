import { readFileSync } from 'node:fs'
import path from 'node:path'

export const corePackage = '@pistonjs/core'
export const databasePackage = '@pistonjs/database'
export const jobsPackage = '@pistonjs/jobs'
export const objectsPackage = '@pistonjs/objects'
export const storagePackage = '@pistonjs/storage'

/** Lists the application's dependencies and always counts the core package. */
export function applicationPackages(root: string): ReadonlySet<string> {
  return new Set([corePackage, ...dependenciesOf(root)])
}

/** Stops a command that would write or start something in another folder. */
export function requireApplication(root: string, name: string): void {
  if (dependenciesOf(root).includes(name)) return

  throw new Error(
    `Run this command from the application root, where package.json lists ${name} in dependencies.`,
  )
}

function dependenciesOf(root: string): readonly string[] {
  const manifest = path.join(root, 'package.json')
  let source: string

  try {
    source = readFileSync(manifest, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []

    throw error
  }

  try {
    const { dependencies } = JSON.parse(source) as {
      dependencies?: Record<string, unknown>
    }

    return Object.keys(dependencies ?? {})
  } catch (cause) {
    throw new Error(`${manifest} is not valid JSON.`, { cause })
  }
}
