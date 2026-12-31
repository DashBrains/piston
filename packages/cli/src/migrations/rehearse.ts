import {
  type LocalDatabase,
  openBlankDatabases,
} from '../database/open-database.js'
import { applyMigrations } from './apply.js'
import { type MigrationTarget, databaseTarget } from './directory.js'
import { requireNoHandEdits } from './hand-edits.js'
import { readMigrations, readObjectMigrations } from './read.js'
import { type Snapshot } from './snapshot.js'
import { type Replaced, createTable } from './table-sql.js'

/** The SQL of a migration, and the previous names of the tables it replaces. */
export interface Changes {
  readonly sql: readonly string[]
  readonly replaced: readonly Replaced[]
  readonly removed: readonly string[]
}

/** Runs the migrations and then a new one on a blank database. */
export async function rehearse(
  root: string,
  previous: Snapshot,
  changes: Changes,
  target: MigrationTarget = databaseTarget,
): Promise<void> {
  const { databases, close } = await openBlankDatabases()
  const [database, generated] = databases

  try {
    await applyOldMigrations(root, database, target)
    await requireSafeReferences(database, changes)

    if (changes.replaced.length > 0) {
      const create = Object.values(previous.tables).map((table) =>
        createTable(previous, table),
      )

      await runBatch(generated, (await Promise.all(create)).flat())

      for (const replaced of changes.replaced) {
        await requireNoHandEdits(
          database,
          generated,
          previous,
          replaced,
          target,
        )
      }
    }

    await runChanges(database, changes.sql, target.directory)
    await requireWorkingObjects(database, target.directory)
  } finally {
    await close()
  }
}

async function runChanges(
  database: LocalDatabase,
  sql: readonly string[],
  directory: string,
): Promise<void> {
  try {
    await runBatch(database, sql)
  } catch (cause) {
    throw new Error(
      `${directory}: The SQL for this change fails on a blank database, so Piston did not write it. ${String(cause)}`,
      { cause },
    )
  }
}

/**
 * A view, or a trigger on another table, can use a column that is gone. SQLite
 * notices when it renames a table, and otherwise when the application uses it.
 */
async function requireWorkingObjects(
  database: LocalDatabase,
  directory: string,
): Promise<void> {
  try {
    await runBatch(database, [
      'CREATE TABLE `__piston_check` (id INTEGER)',
      'ALTER TABLE `__piston_check` RENAME TO `__piston_checked`',
    ])
  } catch (cause) {
    throw new Error(
      `${directory}: This change breaks a view or a trigger that a migration made, so Piston did not write it. Drop that view or trigger in a migration from --empty, generate this change, and then make it again. ${String(cause)}`,
      { cause },
    )
  }
}

async function runBatch(
  database: LocalDatabase,
  sql: readonly string[],
): Promise<void> {
  await database.batch(sql.map((query) => database.prepare(query)))
}

async function applyOldMigrations(
  root: string,
  database: LocalDatabase,
  { directory, object }: MigrationTarget,
): Promise<void> {
  const migrations =
    object === undefined
      ? await readMigrations(root, directory)
      : await readObjectMigrations(root, directory)

  try {
    await applyMigrations(database, migrations, undefined, directory)
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)

    throw new Error(
      `${message}\nThis migration fails on a blank database. Change the file so that it also runs without your local rows, because tests and new machines start with a blank database.`,
      { cause },
    )
  }
}

/**
 * Dropping a table deletes its rows, which a rule such as CASCADE acts on.
 * The deferral turns RESTRICT into NO ACTION, so both leave the rows alone.
 */
async function requireSafeReferences(
  database: LocalDatabase,
  { replaced, removed }: Changes,
): Promise<void> {
  const { results } = await database
    .prepare(
      `SELECT child.name AS child, reference."table" AS parent, reference.on_delete AS rule
      FROM sqlite_master AS child, pragma_foreign_key_list(child.name) AS reference
      WHERE child.type = 'table' AND lower(child.name) <> lower(reference."table")`,
    )
    .all<{ child: string; parent: string; rule: string }>()

  const rebuilt = replaced
    .filter(({ indexes }) => indexes === undefined)
    .map(({ name }) => name)

  for (const { child, parent, rule } of results) {
    const isRule = rule !== 'NO ACTION' && rule !== 'RESTRICT'

    if (isRule && includesName(rebuilt, parent)) {
      throw new Error(
        `${parent}: This change rebuilds the table, and ${child} refers to it with ON DELETE ${rule}, which would change or delete the rows of ${child}. Remove that rule from ${child} in a migration of its own, generate this change, and then add the rule again.`,
      )
    }

    // A rebuild or a removal of the child takes the reference away.
    if (
      includesName(removed, parent) &&
      !includesName([...rebuilt, ...removed], child)
    ) {
      throw new Error(
        `${parent}: This change removes the table, and ${child} still refers to it. Remove that reference from ${child} in a migration of its own first.`,
      )
    }
  }
}

function includesName(names: readonly string[], name: string): boolean {
  return names.some((other) => other.toLowerCase() === name.toLowerCase())
}
