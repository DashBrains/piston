import { type Snapshot, type Table, ownTable } from './snapshot.js'

/** The SQL of a migration, and the tables that it copies into a new one. */
export interface Changes {
  readonly sql: readonly string[]
  readonly rebuilt: readonly string[]
}

/**
 * Rewrites Drizzle Kit's table rebuilds for D1, which runs a migration in one
 * batch. Drizzle Kit switches foreign keys off, which has no effect there.
 */
export function rewriteRebuilds(
  previous: Snapshot,
  snapshot: Snapshot,
  generated: readonly string[],
): Changes {
  const sql = generated.filter(
    (query) => !query.startsWith('PRAGMA foreign_keys='),
  )

  const rebuilt: string[] = []

  for (const [name, table] of Object.entries(snapshot.tables)) {
    const before = ownTable(previous, name) ?? renamedTable(previous, name, sql)

    if (before === undefined) continue

    const { added, removed } = changedColumns(name, before, table, sql)
    requireDefaults(name, table, added)

    const start = sql.findIndex((query) =>
      query.startsWith(`CREATE TABLE \`__new_${name}\` (`),
    )

    if (start === -1) continue

    requireSameTypes(name, before, table)

    if (added.length > 0 && removed.length > 0) {
      throw new Error(
        `${name}: This change rebuilds the table, adds a field and removes another. Generate one migration that removes the field, then one for the rest.`,
      )
    }

    const columns = Object.keys(table.columns)
    const kept = columns.filter((column) => !added.includes(column))
    const [create = '', ...rest] = sql.slice(start, start + 4)

    requireKnownRebuild(name, columns, rest)
    sql.splice(start, 4, ...rebuild(name, create, kept))
    rebuilt.push(name)
  }

  if (rebuilt.length > 0) sql.unshift('PRAGMA defer_foreign_keys = true;')

  return { sql, rebuilt }
}

/**
 * Copies the rows out and back in, because only an insert into the table with
 * the final name makes the references of its children valid again. The rows in
 * `sqlite_sequence` keep the IDs of deleted records from being used again.
 */
function rebuild(
  name: string,
  create: string,
  kept: readonly string[],
): string[] {
  const old = `__old_${name}`
  // A quoted name that is not a column would be read as a text.
  const columns = kept.map((column) => `\`${column}\``).join(', ')

  return [
    `CREATE TABLE \`${old}\` AS SELECT * FROM \`${name}\`;`,
    `UPDATE sqlite_sequence SET name = '${old}' WHERE name = '${name}';`,
    `DROP TABLE \`${name}\`;`,
    create.replace(`\`__new_${name}\``, `\`${name}\``),
    `INSERT INTO \`${name}\` (${columns}) SELECT ${columns} FROM \`${old}\`;`,
    `DELETE FROM sqlite_sequence WHERE name = '${name}';`,
    `UPDATE sqlite_sequence SET name = '${name}' WHERE name = '${old}';`,
    `DROP TABLE \`${old}\`;`,
  ]
}

/** Stops when another version of Drizzle Kit writes a rebuild differently. */
function requireKnownRebuild(
  name: string,
  columns: readonly string[],
  statements: readonly string[],
): void {
  const list = columns.map((column) => `"${column}"`).join(', ')

  const expected = [
    `INSERT INTO \`__new_${name}\`(${list}) SELECT ${list} FROM \`${name}\`;`,
    `DROP TABLE \`${name}\`;`,
    `ALTER TABLE \`__new_${name}\` RENAME TO \`${name}\`;`,
  ]

  if (expected.every((query, index) => statements[index] === query)) return

  throw new Error(
    `${name}: Piston does not know the SQL that Drizzle Kit wrote to rebuild this table. Install the drizzle-kit version that @pistonjs/cli asks for.`,
  )
}

function changedColumns(
  name: string,
  before: Table,
  after: Table,
  sql: readonly string[],
): { added: string[]; removed: string[] } {
  const renames = sql.filter((query) =>
    query.startsWith(`ALTER TABLE \`${name}\` RENAME COLUMN `),
  )

  return {
    added: Object.keys(after.columns).filter(
      (column) =>
        !Object.hasOwn(before.columns, column) &&
        !renames.some((query) => query.endsWith(` TO "${column}";`)),
    ),
    removed: Object.keys(before.columns).filter(
      (column) =>
        !Object.hasOwn(after.columns, column) &&
        !renames.some((query) =>
          query.includes(` RENAME COLUMN "${column}" TO `),
        ),
    ),
  }
}

function requireDefaults(
  name: string,
  table: Table,
  added: readonly string[],
): void {
  for (const field of added) {
    const column = table.columns[field]

    if (column?.notNull && column.default === undefined) {
      throw new Error(
        `${name}.${field}: SQLite cannot add a required column without a default to an existing table. Give the field a default that is not a function, or add it as optional, fill it and then make it required.`,
      )
    }
  }
}

/** SQLite converts the copied values, so the text 007 would become 7. */
function requireSameTypes(name: string, before: Table, after: Table): void {
  for (const [field, { type }] of Object.entries(after.columns)) {
    const old = before.columns[field]?.type

    if (old !== undefined && old !== type) {
      throw new Error(
        `${name}.${field}: Changing a column from ${old} to ${type} can change its values. Add a field with the new type, fill it in a migration from --empty, and then remove the old field.`,
      )
    }
  }
}

function renamedTable(
  previous: Snapshot,
  name: string,
  sql: readonly string[],
): Table | undefined {
  const old = Object.keys(previous.tables).find((before) =>
    sql.includes(`ALTER TABLE \`${before}\` RENAME TO \`${name}\`;`),
  )

  return old === undefined ? undefined : previous.tables[old]
}
