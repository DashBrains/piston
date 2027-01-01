import {
  type LocalDatabase,
  openBlankDatabases,
} from '../database/open-database.js'
import { applyMigrations } from './apply.js'
import { type MigrationTarget } from './directory.js'
import { readMigrations, readObjectMigrations } from './read.js'

export interface SchemaRemoval {
  readonly migration: string
  readonly table: string
  readonly column?: string
}

interface Table {
  readonly name: string
  readonly kind: ColumnRow['tableKind']
  readonly columns: Map<string, string>
}

interface ColumnRow {
  readonly tableName: string
  readonly tableKey: string
  readonly tableKind: 'table' | 'virtual' | 'view'
  readonly columnName: string
  readonly columnKey: string
}

/** Finds pending removals. Pass the applied names in the order they ran. */
export async function unsafeMigrations(
  root: string,
  { directory, object }: MigrationTarget,
  appliedNames: readonly string[],
): Promise<SchemaRemoval[]> {
  const migrations =
    object === undefined
      ? await readMigrations(root, directory)
      : await readObjectMigrations(root, directory)

  const applied = new Set(appliedNames)
  const pending = migrations.filter(({ name }) => !applied.has(name))

  if (pending.length === 0) return []

  const files = new Map(
    migrations.map((migration) => [migration.name, migration]),
  )

  const history = [...applied].map((name) => {
    const migration = files.get(name)

    if (migration === undefined) {
      throw new Error(
        `${directory}/${name}: Restore this applied migration before checking pending migrations.`,
      )
    }

    return migration
  })

  const {
    databases: [database],
    close,
  } = await openBlankDatabases()

  try {
    await applyMigrations(database, history, undefined, directory)
    const deployed = await selectableSchema(database)
    const removals: SchemaRemoval[] = []

    for (const migration of pending) {
      await applyMigrations(database, [migration], undefined, directory)
      const current = await selectableSchema(database)
      removals.push(...removedNames(migration.name, deployed, current))
    }

    return removals
  } finally {
    await close()
  }
}

async function selectableSchema(
  database: LocalDatabase,
): Promise<Map<string, Table>> {
  // An invalid view has zero columns. SQLite cannot run table_xinfo on it.
  const { results } = await database
    .prepare(
      `SELECT t.name AS tableName, lower(t.name) AS tableKey, t.type AS tableKind,
              c.name AS columnName, lower(c.name) AS columnKey
       FROM pragma_table_list AS t
       CROSS JOIN pragma_table_xinfo(t.name, 'main') AS c
       WHERE t.schema = 'main' AND t.ncol > 0 AND t.type <> 'shadow'
         AND lower(t.name) NOT GLOB 'sqlite_*' AND lower(t.name) <> 'd1_migrations'
       ORDER BY tableKey, c.cid`,
    )
    .all<ColumnRow>()

  const tables = new Map<string, Table>()

  for (const {
    tableKey,
    tableName,
    tableKind,
    columnKey,
    columnName,
  } of results) {
    let table = tables.get(tableKey)

    if (table === undefined) {
      table = { name: tableName, kind: tableKind, columns: new Map() }
      tables.set(tableKey, table)
    }

    table.columns.set(columnKey, columnName)
  }

  return tables
}

/** Keeps only deployed names that have survived every pending file so far. */
function removedNames(
  migration: string,
  deployed: Map<string, Table>,
  current: ReadonlyMap<string, Table>,
): SchemaRemoval[] {
  const removals: SchemaRemoval[] = []

  for (const [key, { name: table, kind, columns }] of deployed) {
    const after = current.get(key)
    const becameView = kind !== 'view' && after?.kind === 'view'
    const becameVirtual = kind === 'table' && after?.kind === 'virtual'

    if (after === undefined || becameView || becameVirtual) {
      removals.push({ migration, table })
      deployed.delete(key)
      continue
    }

    for (const [columnKey, column] of columns) {
      if (after.columns.has(columnKey)) continue

      removals.push({ migration, table, column })
      columns.delete(columnKey)
    }
  }

  return removals
}
