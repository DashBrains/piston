import { type MigrationTarget, databaseTarget } from './directory.js'
import { type Rebuild, deferForeignKeys, rebuildSql } from './rebuild.js'
import { type Changes, rehearse } from './rehearse.js'
import { type AskRename, type Renamed, applyRenames } from './renames.js'
import {
  type Snapshot,
  type Table,
  own,
  readSnapshot,
  snapshotOf,
} from './snapshot.js'
import {
  type Replaced,
  changeTable,
  createTable,
  tableDiffSql,
} from './table-sql.js'

export interface SchemaChanges {
  readonly name: string
  readonly sql: readonly string[]
  readonly snapshot: Snapshot
  /** The tables and columns whose data the SQL deletes. */
  readonly deleted: readonly string[]
}

/** Lists the tables whose models differ from the saved schema snapshot. */
export async function changedTables(
  root: string,
  tables: Readonly<Record<string, unknown>>,
  target: MigrationTarget = databaseTarget,
): Promise<string[]> {
  const previous = await readSnapshot(root, target.schemaFile)
  const snapshot = await snapshotOf(tables, target.schemaFile)
  const changed: string[] = []

  for (const before of Object.values(previous.tables)) {
    const after = own(snapshot.tables, before.name)

    if (
      after === undefined ||
      (await tableDiffSql(snapshot, before, after)).length > 0
    ) {
      changed.push(before.name)
    }
  }

  for (const table of Object.values(snapshot.tables)) {
    if (!Object.hasOwn(previous.tables, table.name)) {
      changed.push(table.name)
    }
  }

  return changed.sort()
}

/** Compares the models' tables with what the migrations add up to. */
export async function schemaChanges(
  root: string,
  tables: Readonly<Record<string, unknown>>,
  ask: AskRename,
  target: MigrationTarget = databaseTarget,
): Promise<SchemaChanges> {
  const previous = await readSnapshot(root, target.schemaFile)
  const snapshot = await snapshotOf(tables, target.schemaFile)
  const renamed = await applyRenames(previous, snapshot, ask, target)
  const changes = await migrationSql(renamed, snapshot, tables)

  if (changes.sql.length > 0) await rehearse(root, previous, changes, target)

  return {
    name: changeName(previous, snapshot),
    sql: changes.sql,
    snapshot,
    deleted: deletedParts(renamed.snapshot, snapshot),
  }
}

async function migrationSql(
  { snapshot: before, sql: renames, oldNames }: Renamed,
  after: Snapshot,
  tables: Readonly<Record<string, unknown>>,
): Promise<Changes> {
  const changed: string[] = []
  const rebuilds: Rebuild[] = []
  const replaced: Replaced[] = []
  const removed: string[] = []

  for (const old of childrenFirst(Object.values(before.tables))) {
    const { name } = old
    const table = own(after.tables, name)

    if (table === undefined) {
      removed.push(name)
      continue
    }

    const change = await changeTable(
      after,
      old,
      table,
      columnsWithoutDefault(own(tables, name)),
    )

    changed.push(...change.sql)

    if (change.rebuild) rebuilds.push(change.rebuild)

    if (change.replaced) {
      replaced.push({ ...change.replaced, name: oldNames.get(name) ?? name })
    }
  }

  const created: string[] = []

  for (const table of Object.values(after.tables)) {
    if (Object.hasOwn(before.tables, table.name)) continue

    created.push(...(await createTable(after, table)))
  }

  // Changed tables can refer to new ones, and until then to removed ones.
  const sql = [
    ...renames,
    ...rebuildSql(rebuilds, created),
    ...changed,
    ...removed.map((name) => `DROP TABLE \`${name}\`;`),
  ]

  if (rebuilds.length > 0 || removed.length > 0) sql.unshift(deferForeignKeys)

  return { sql, replaced, removed }
}

function deletedParts(before: Snapshot, after: Snapshot): string[] {
  return Object.values(before.tables).flatMap(({ name, columns }) => {
    const table = own(after.tables, name)

    if (table === undefined) return [`table ${name}`]

    return Object.keys(columns)
      .filter((column) => !Object.hasOwn(table.columns, column))
      .map((column) => `column ${name}.${column}`)
  })
}

/**
 * Puts a table before the ones that it refers to. Dropping a table runs its
 * ON DELETE rules, which fail when another table of the child is gone.
 */
function childrenFirst(tables: readonly Table[]): Table[] {
  const left = [...tables]
  const ordered: Table[] = []

  const hasChild = ({ name }: Table) =>
    left.some(
      (other) =>
        other.name !== name &&
        Object.values(other.foreignKeys).some(
          ({ tableTo }) => tableTo === name,
        ),
    )

  while (left.length > 0) {
    const index = left.findIndex((table) => !hasChild(table))
    // Tables that refer to each other have no first one.
    ordered.push(...left.splice(Math.max(index, 0), 1))
  }

  return ordered
}

/** Names a migration after its tables, such as `create_comments_and_posts`. */
function changeName(previous: Snapshot, snapshot: Snapshot): string {
  const names = new Set([
    ...Object.keys(previous.tables),
    ...Object.keys(snapshot.tables),
  ])

  const changed = [...names]
    .filter(
      (name) =>
        JSON.stringify(own(previous.tables, name)) !==
        JSON.stringify(own(snapshot.tables, name)),
    )
    .sort()

  const isNew = changed.every(
    (name) => own(previous.tables, name) === undefined,
  )

  const words = changed.map((name) =>
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, ''),
  )

  const action = isNew ? 'create' : 'change'

  // A file name has a limit, and a longer list is hard to read.
  return words.length > 3
    ? `${action}_${words.length}_tables`
    : `${action}_${words.join('_and_')}`
}

/** File fields use a custom column and have no database default. */
function columnsWithoutDefault(table: unknown): ReadonlySet<string> {
  if (typeof table !== 'object' || table === null) return new Set()

  const names = new Set<string>()

  for (const column of Object.values(table)) {
    if (
      typeof column === 'object' &&
      column !== null &&
      'columnType' in column &&
      column.columnType === 'SQLiteCustomColumn' &&
      'name' in column &&
      typeof column.name === 'string'
    ) {
      names.add(column.name)
    }
  }

  return names
}
