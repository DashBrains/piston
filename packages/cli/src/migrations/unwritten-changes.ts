import {
  applicationPackages,
  databasePackage,
} from '../application-packages.js'
import { changedTables } from './schema.js'
import { loadMigrationTargets } from './targets.js'

/**
 * Lists tables whose models differ from the saved schema snapshots, without
 * asking questions, writing files or starting the local runtime.
 */
export async function modelsWithoutMigration(root: string): Promise<string[]> {
  if (!applicationPackages(root).has(databasePackage)) return []

  const targets = await loadMigrationTargets(root, { write: false })
  const database: string[] = []
  const objects: string[] = []

  const sorted = [
    ...targets.filter(({ target }) => target.object === undefined),
    ...targets
      .filter(({ target }) => target.object !== undefined)
      .sort((a, b) =>
        compareNames(a.target.object ?? '', b.target.object ?? ''),
      ),
  ]

  for (const { target, tables } of sorted) {
    const changed = await changedTables(root, tables, target)

    if (target.object === undefined) {
      database.push(...changed)
    } else {
      for (const table of changed) {
        objects.push(`${target.object}: ${table}`)
      }
    }
  }

  return [...database, ...objects]
}

function compareNames(a: string, b: string): number {
  if (a < b) return -1
  if (a > b) return 1

  return 0
}
