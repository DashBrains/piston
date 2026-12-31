import { type LocalDatabase, openDatabase } from '../database/open-database.js'
import { workerSettings } from '../worker-settings.js'
import { applyMigrations } from './apply.js'
import { migrationsDirectory } from './directory.js'
import { readMigrations } from './read.js'
import { type Changes } from './rebuild.js'
import { type Snapshot } from './snapshot.js'

interface SchemaObject {
  readonly type: string
  readonly name: string
}

/**
 * Runs the migrations and a new rebuild on a blank database. A migration
 * written by hand can add things that the models do not show, and a rebuild
 * would remove those without an error.
 */
export async function rehearse(
  root: string,
  previous: Snapshot,
  { sql, rebuilt }: Changes,
): Promise<void> {
  const { database, close } = await openDatabase({
    worker: { name: 'rehearsal', ...workerSettings },
  })

  try {
    await applyMigrations(database, await readMigrations(root))
    await requireSafeReferences(database, rebuilt)

    const before = await writtenObjects(database, previous)
    await database.batch(sql.map((query) => database.prepare(query)))
    const after = await writtenObjects(database, previous)

    const lost = before.find(
      ({ name }) => !after.some((object) => object.name === name),
    )

    if (lost !== undefined) {
      throw new Error(
        `${migrationsDirectory}: This change rebuilds ${rebuilt.join(' and ')}, which would remove the ${lost.type} ${lost.name}. Drop it in a migration from --empty first, and create it again after this change.`,
      )
    }
  } finally {
    await close()
  }
}

/** Dropping a table deletes its rows, which these references act on. */
async function requireSafeReferences(
  database: LocalDatabase,
  rebuilt: readonly string[],
): Promise<void> {
  const { results } = await database
    .prepare(
      `SELECT child.name AS child, reference."table" AS parent, reference.on_delete AS action
      FROM sqlite_master AS child, pragma_foreign_key_list(child.name) AS reference
      WHERE child.type = 'table' AND reference.on_delete <> 'NO ACTION'`,
    )
    .all<{ child: string; parent: string; action: string }>()

  const unsafe = results.find(({ parent }) => rebuilt.includes(parent))

  if (unsafe === undefined) return

  throw new Error(
    `${migrationsDirectory}: This change rebuilds ${unsafe.parent}, and ${unsafe.child} refers to it with ON DELETE ${unsafe.action}, which would change or block those rows. Remove that rule from ${unsafe.child} first.`,
  )
}

/** The indexes, triggers and views that only a migration by hand has made. */
async function writtenObjects(
  database: LocalDatabase,
  previous: Snapshot,
): Promise<SchemaObject[]> {
  const { results } = await database
    .prepare(
      `SELECT type, name FROM sqlite_master
      WHERE type IN ('index', 'trigger', 'view') AND sql IS NOT NULL`,
    )
    .all<SchemaObject>()

  const generated = new Set(
    Object.values(previous.tables).flatMap(({ indexes }) =>
      Object.keys(indexes),
    ),
  )

  return results.filter(({ name }) => !generated.has(name))
}
