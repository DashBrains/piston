import { readFileSync } from 'node:fs'
import path from 'node:path'

export const corePackage = '@pistonjs/core'
export const databasePackage = '@pistonjs/database'

/** Lists what the application installs. A test fixture may have no package.json. */
export function applicationPackages(root: string): ReadonlySet<string> {
  const packages = new Set([corePackage])
  const manifest = path.join(root, 'package.json')
  let source: string

  try {
    source = readFileSync(manifest, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return packages

    throw error
  }

  try {
    const { dependencies } = JSON.parse(source) as {
      dependencies?: Record<string, unknown>
    }

    for (const name of Object.keys(dependencies ?? {})) packages.add(name)
  } catch (cause) {
    throw new Error(`${manifest} is not valid JSON.`, { cause })
  }

  return packages
}
