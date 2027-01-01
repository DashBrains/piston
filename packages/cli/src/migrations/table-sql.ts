import { generateSQLiteMigration } from 'drizzle-kit/api'
import { type Rebuild, quoted, rebuild } from './rebuild.js'
import { type Column, type Snapshot, type Table, own } from './snapshot.js'

/** A table that a migration replaces or whose indexes it makes again. */
export interface Replaced {
  readonly name: string
  readonly removedColumns: readonly string[]
  /** The indexes that it makes again, or undefined when it replaces the table. */
  readonly indexes?: readonly string[]
}

export interface TableChange {
  readonly sql: readonly string[]
  readonly rebuild?: Rebuild
  readonly replaced: Replaced | undefined
}

/** The statements that make a table and its indexes. */
export function createTable(
  snapshot: Snapshot,
  table: Table,
): Promise<string[]> {
  return compare(snapshot, undefined, table)
}

/**
 * The raw Drizzle Kit statements that change a table in two passes. Each pass
 * only removes or only adds, so Drizzle Kit never asks about names.
 */
export async function tableDiffSql(
  snapshot: Snapshot,
  before: Table,
  after: Table,
  shared: Table = sharedParts(before, after),
): Promise<string[]> {
  if (JSON.stringify(before) === JSON.stringify(after)) return []

  return [
    ...(await compare(snapshot, before, shared)),
    ...(await compare(snapshot, shared, after)),
  ]
}

/** The statements that change a table which already exists. */
export async function changeTable(
  snapshot: Snapshot,
  before: Table,
  after: Table,
  withoutDefault: ReadonlySet<string> = new Set(),
): Promise<TableChange> {
  const { name } = after
  const shared = sharedParts(before, after)
  requireSameTypes(shared, after)
  requireDefaults(before, after, withoutDefault)

  const sql = await tableDiffSql(snapshot, before, after, shared)

  const removedColumns = Object.keys(before.columns).filter(
    (column) => !Object.hasOwn(after.columns, column),
  )

  const mustRebuild =
    sql.some((query) => query.startsWith(`CREATE TABLE \`__new_${name}\` (`)) ||
    addsReferenceWithDefault(before, after)

  if (mustRebuild) {
    const copies = new Map(
      Object.values(shared.columns).map((column) => [
        column.name,
        copiedValue(column, own(after.columns, column.name)),
      ]),
    )

    return {
      sql: [],
      rebuild: rebuild(name, await createTable(snapshot, after), copies),
      replaced: { name, removedColumns },
    }
  }

  const indexes = indexesMadeAgain(before, after)

  return {
    sql: sql.map((query) => completeReference(query, after)),
    replaced:
      indexes.length > 0 ? { name, removedColumns, indexes } : undefined,
  }
}

async function compare(
  snapshot: Snapshot,
  before: Table | undefined,
  after: Table,
): Promise<string[]> {
  const only = (table: Table | undefined) => ({
    ...snapshot,
    tables: table === undefined ? {} : { [table.name]: table },
  })

  const sql = await generateSQLiteMigration(only(before), only(after))

  return sql.map((statement) => statement.trim())
}

/** The table with only what is the same before and after a change. */
function sharedParts(before: Table, after: Table): Table {
  const same = <T>(
    old: Readonly<Record<string, T>>,
    current: Readonly<Record<string, T>>,
  ): Record<string, T> =>
    Object.fromEntries(
      Object.entries(old).filter(
        ([key, value]) =>
          JSON.stringify(value) === JSON.stringify(own(current, key)),
      ),
    )

  return {
    name: after.name,
    columns: Object.fromEntries(
      Object.entries(before.columns).filter(([column]) =>
        Object.hasOwn(after.columns, column),
      ),
    ),
    indexes: same(before.indexes, after.indexes),
    foreignKeys: same(before.foreignKeys, after.foreignKeys),
    compositePrimaryKeys: same(
      before.compositePrimaryKeys,
      after.compositePrimaryKeys,
    ),
    uniqueConstraints: same(before.uniqueConstraints, after.uniqueConstraints),
    checkConstraints: same(before.checkConstraints, after.checkConstraints),
  }
}

/** A field that becomes required can hold null in rows that exist. */
function copiedValue(before: Column, after: Column | undefined): string {
  const name = quoted(before.name)

  return !before.notNull && after?.notNull && after.default !== undefined
    ? `ifnull(${name}, ${String(after.default)})`
    : name
}

/** SQLite refuses to add such a column, but only when the table has rows. */
function addsReferenceWithDefault(before: Table, after: Table): boolean {
  return Object.values(after.foreignKeys)
    .flatMap(({ columnsFrom }) => columnsFrom)
    .some(
      (column) =>
        !Object.hasOwn(before.columns, column) &&
        own(after.columns, column)?.default !== undefined,
    )
}

/** Drizzle Kit leaves the quotes and actions out when it adds a reference. */
function completeReference(query: string, table: Table): string {
  for (const key of Object.values(table.foreignKeys)) {
    const { columnsFrom, tableTo, columnsTo, onUpdate, onDelete } = key
    const start = `ALTER TABLE \`${table.name}\` ADD \`${columnsFrom.join()}\` `
    const end = ` REFERENCES ${tableTo}(${columnsTo.join()});`

    if (!query.startsWith(start) || !query.endsWith(end)) continue

    const actions = [
      onUpdate === undefined ? '' : ` ON UPDATE ${onUpdate}`,
      onDelete === undefined ? '' : ` ON DELETE ${onDelete}`,
    ].join('')

    return `${query.slice(0, -end.length)} REFERENCES \`${tableTo}\`(${columnsTo.map(quoted).join()})${actions};`
  }

  return query
}

/** A new table or column name gives a unique index another name. */
function indexesMadeAgain(before: Table, after: Table): string[] {
  const columnsOf = (index: { readonly columns: readonly string[] }) =>
    JSON.stringify(index.columns)

  const kept = new Set(Object.values(after.indexes).map(columnsOf))

  return Object.entries(before.indexes)
    .filter(
      ([name, index]) =>
        !Object.hasOwn(after.indexes, name) && kept.has(columnsOf(index)),
    )
    .map(([name]) => name)
}

function isUnique({ indexes }: Table, column: string): boolean {
  return Object.values(indexes).some(
    ({ isUnique, columns }) => isUnique && columns.join() === column,
  )
}

function requireDefaults(
  before: Table,
  after: Table,
  withoutDefault: ReadonlySet<string>,
): void {
  for (const { name, notNull, default: value } of Object.values(
    after.columns,
  )) {
    if (Object.hasOwn(before.columns, name)) continue

    if (notNull && value === undefined) {
      const advice = withoutDefault.has(name)
        ? 'Add it as optional, fill it and then make it required.'
        : 'Give the field a default that is not a function, or add it as optional, fill it and then make it required.'

      throw new Error(
        `${after.name}.${name}: SQLite cannot add a required column without a default to an existing table. ${advice}`,
      )
    }

    if (value !== undefined && isUnique(after, name)) {
      throw new Error(
        `${after.name}.${name}: Every existing record would get the same default, and the column is unique. Add the field as optional, fill it and then give it the default.`,
      )
    }
  }
}

/** SQLite converts the copied values, so the text 007 would become 7. */
function requireSameTypes(before: Table, after: Table): void {
  for (const { name, type } of Object.values(after.columns)) {
    const old = own(before.columns, name)?.type

    if (old !== undefined && old !== type) {
      throw new Error(
        `${after.name}.${name}: Changing a column from ${old} to ${type} can change its values. Keep the old field and add one with the new type and another name. Fill it in a migration from --empty, and then remove the old field.`,
      )
    }
  }
}
