import { type MigrationTarget } from './directory.js'
import { type ForeignKey, type Snapshot, type Table, own } from './snapshot.js'

export interface RenameQuestion {
  /** What to name in an error, such as a table or the schema file. */
  readonly subject: string
  /** The Durable Object class that holds the table, if it is not in D1. */
  readonly object?: string | undefined
  readonly kind: 'table' | 'column'
  readonly removed: string
  readonly added: readonly string[]
}

/** Returns the new name, or undefined when the table or column was removed. */
export type AskRename = (
  question: RenameQuestion,
) => Promise<string | undefined>

export interface Renamed {
  /** The previous snapshot with the new names. */
  readonly snapshot: Snapshot
  readonly sql: readonly string[]
  /** The previous name of each table that has a new one. */
  readonly oldNames: ReadonlyMap<string, string>
}

/** Asks which removed names became new ones, and gives the snapshot those names. */
export async function applyRenames(
  previous: Snapshot,
  current: Snapshot,
  ask: AskRename,
  { schemaFile, object }: MigrationTarget,
): Promise<Renamed> {
  let snapshot = previous
  const sql: string[] = []
  const oldNames = new Map<string, string>()

  const tables = await findRenames(previous.tables, current.tables, (names) =>
    ask({ subject: schemaFile, object, kind: 'table', ...names }),
  )

  for (const [from, to] of tables) {
    snapshot = renameTable(snapshot, from, to)
    oldNames.set(to, from)
    sql.push(...renameTableSql(from, to))
  }

  for (const { name, columns } of Object.values(current.tables)) {
    const before = own(snapshot.tables, name)

    if (before === undefined) continue

    const renames = await findRenames(before.columns, columns, (names) =>
      ask({ subject: name, object, kind: 'column', ...names }),
    )

    for (const [from, to] of renames) {
      snapshot = renameColumn(snapshot, name, from, to)

      sql.push(
        `ALTER TABLE \`${name}\` RENAME COLUMN \`${from}\` TO \`${to}\`;`,
      )
    }
  }

  return { snapshot, sql, oldNames }
}

async function findRenames(
  before: object,
  after: object,
  ask: (
    names: Pick<RenameQuestion, 'removed' | 'added'>,
  ) => Promise<string | undefined>,
): Promise<Map<string, string>> {
  const renames = new Map<string, string>()
  let added = Object.keys(after).filter((name) => !Object.hasOwn(before, name))

  for (const removed of Object.keys(before)) {
    if (Object.hasOwn(after, removed) || added.length === 0) continue

    const to = await ask({ removed, added })

    if (to === undefined) continue

    renames.set(removed, to)
    added = added.filter((name) => name !== to)
  }

  return renames
}

function renameTableSql(from: string, to: string): string[] {
  // SQLite says that the new name exists when only its case changes.
  const steps =
    from.toLowerCase() === to.toLowerCase()
      ? [from, `__old_${from}`, to]
      : [from, to]

  return steps
    .slice(1)
    .map(
      (name, index) => `ALTER TABLE \`${steps[index]}\` RENAME TO \`${name}\`;`,
    )
}

function renameTable(snapshot: Snapshot, from: string, to: string): Snapshot {
  const rename = (name: string) => (name === from ? to : name)

  return mapTables(snapshot, (table) => ({
    ...table,
    name: rename(table.name),
    foreignKeys: mapForeignKeys(table, (key) => ({
      ...key,
      tableFrom: rename(key.tableFrom),
      tableTo: rename(key.tableTo),
    })),
  }))
}

function renameColumn(
  snapshot: Snapshot,
  tableName: string,
  from: string,
  to: string,
): Snapshot {
  const rename = (name: string) => (name === from ? to : name)

  return mapTables(snapshot, (table) => {
    const foreignKeys = mapForeignKeys(table, (key) => ({
      ...key,
      ...(key.tableFrom === tableName && {
        columnsFrom: key.columnsFrom.map(rename),
      }),
      ...(key.tableTo === tableName && {
        columnsTo: key.columnsTo.map(rename),
      }),
    }))

    if (table.name !== tableName) return { ...table, foreignKeys }

    const renameIn = (entries: Table['indexes']) =>
      mapValues(entries, (entry) => ({
        ...entry,
        columns: entry.columns.map(rename),
      }))

    return {
      ...table,
      foreignKeys,
      columns: Object.fromEntries(
        Object.values(table.columns).map((column) => {
          const name = rename(column.name)

          return [name, { ...column, name }]
        }),
      ),
      indexes: renameIn(table.indexes),
      compositePrimaryKeys: renameIn(table.compositePrimaryKeys),
      uniqueConstraints: renameIn(table.uniqueConstraints),
    }
  })
}

function mapTables(
  snapshot: Snapshot,
  change: (table: Table) => Table,
): Snapshot {
  const tables = Object.values(snapshot.tables).map(change)

  return {
    ...snapshot,
    tables: Object.fromEntries(tables.map((table) => [table.name, table])),
  }
}

/** Drizzle names a foreign key after its tables and columns. */
function mapForeignKeys(
  { foreignKeys }: Table,
  change: (key: ForeignKey) => ForeignKey,
): Table['foreignKeys'] {
  const keys = Object.values(foreignKeys).map((key) => {
    const changed = change(key)

    return key.name === derivedName(key)
      ? { ...changed, name: derivedName(changed) }
      : changed
  })

  return Object.fromEntries(keys.map((key) => [key.name, key]))
}

function derivedName(key: ForeignKey): string {
  const { tableFrom, columnsFrom, tableTo, columnsTo } = key

  return [tableFrom, ...columnsFrom, tableTo, ...columnsTo, 'fk'].join('_')
}

function mapValues<T>(
  entries: Readonly<Record<string, T>>,
  change: (value: T) => T,
): Record<string, T> {
  return Object.fromEntries(
    Object.entries(entries).map(([name, value]) => [name, change(value)]),
  )
}
