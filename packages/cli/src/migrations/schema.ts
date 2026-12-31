import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  generateSQLiteDrizzleJson,
  generateSQLiteMigration,
} from 'drizzle-kit/api'

export const schemaFile = 'db/schema.json'
interface Snapshot {
  id: string
  tables: Record<
    string,
    {
      columns: Record<string, { notNull: boolean; default?: unknown }>
    }
  >
}

/** Drizzle Kit gives each snapshot a random ID. A fixed one keeps diffs small. */
const origin = '00000000-0000-0000-0000-000000000000'

export async function schemaChanges(
  root: string,
  tables: Record<string, unknown>,
): Promise<{ name: string; sql: string[]; snapshot: Snapshot }> {
  const previous = await readSnapshot(root)
  const snapshot: Snapshot = await generateSQLiteDrizzleJson(tables)
  snapshot.id = origin

  for (const table of Object.keys(tables)) {
    if (!Object.hasOwn(snapshot.tables, table)) {
      throw new Error(
        `${table}: Drizzle Kit could not include this table in db/schema.json.`,
      )
    }
  }

  requireTerminalForRenames(previous, snapshot)

  let sql: string[]

  try {
    sql = await generateSQLiteMigration(previous, snapshot)
  } catch (cause) {
    throw new Error(`${schemaFile}: ${String(cause)}`, { cause })
  }

  return {
    name: changeName(previous, snapshot),
    sql: forD1(previous, snapshot, sql),
    snapshot,
  }
}

async function readSnapshot(root: string): Promise<Snapshot> {
  try {
    return JSON.parse(
      readFileSync(path.join(root, schemaFile), 'utf8'),
    ) as Snapshot
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new Error(`${schemaFile}: ${String(cause)}`, { cause })
    }

    return generateSQLiteDrizzleJson({})
  }
}

function requireTerminalForRenames(
  previous: Snapshot,
  snapshot: Snapshot,
): void {
  if (process.stdin.isTTY && process.stdout.isTTY) return

  function requireTerminal(
    before: object,
    after: object,
    subject: string,
  ): void {
    const added = Object.keys(after).some(
      (name) => !Object.hasOwn(before, name),
    )

    const removed = Object.keys(before).some(
      (name) => !Object.hasOwn(after, name),
    )

    if (added && removed) {
      throw new Error(
        `${subject}: Run piston generate migration in a terminal to confirm whether a name changed.`,
      )
    }
  }

  requireTerminal(previous.tables, snapshot.tables, schemaFile)

  for (const [table, current] of Object.entries(snapshot.tables)) {
    const before = ownTable(previous, table)

    if (before) requireTerminal(before.columns, current.columns, table)
  }
}

function rewriteRebuilds(
  previous: Snapshot,
  snapshot: Snapshot,
  sql: string[],
): void {
  for (const [table, current] of Object.entries(snapshot.tables)) {
    const before =
      ownTable(previous, table) ?? renamedTable(previous, table, sql)

    if (!before) continue

    const fields = Object.keys(current.columns)

    const renames = sql.filter((query) =>
      query.startsWith(`ALTER TABLE \`${table}\` RENAME COLUMN `),
    )

    const added = fields.filter(
      (field) =>
        !Object.hasOwn(before.columns, field) &&
        !renames.some((query) => query.endsWith(` TO "${field}";`)),
    )

    for (const field of added) {
      const column = current.columns[field]

      if (column?.notNull && column.default === undefined) {
        throw new Error(
          `${table}.${field}: SQLite cannot add a required column without a default to an existing table. Give the field a default that is not a function, or add it as optional, fill it and then make it required.`,
        )
      }
    }

    if (added.length === 0) continue

    const copyAll = copyRows(table, fields)
    const copyIndex = sql.indexOf(copyAll)

    if (copyIndex === -1) continue

    const removed = Object.keys(before.columns).some(
      (field) =>
        !Object.hasOwn(current.columns, field) &&
        !renames.some((query) =>
          query.includes(` RENAME COLUMN "${field}" TO `),
        ),
    )

    if (removed) {
      throw new Error(
        `${table}: Generate column renames or removals separately from changes that rebuild the table.`,
      )
    }

    // SQLite can read a quoted missing column as a string. Let the new
    // table supply defaults for fields that the old table does not have.
    sql[copyIndex] = copyRows(
      table,
      fields.filter((field) => !added.includes(field)),
    )
  }
}

function copyRows(table: string, fields: readonly string[]): string {
  const columns = fields.map((field) => `"${field}"`).join(', ')

  return `INSERT INTO \`__new_${table}\`(${columns}) SELECT ${columns} FROM \`${table}\`;`
}

function ownTable(
  snapshot: Snapshot,
  name: string,
): Snapshot['tables'][string] | undefined {
  return Object.hasOwn(snapshot.tables, name)
    ? snapshot.tables[name]
    : undefined
}

function renamedTable(
  previous: Snapshot,
  table: string,
  sql: string[],
): Snapshot['tables'][string] | undefined {
  for (const name of Object.keys(previous.tables)) {
    if (sql.includes(`ALTER TABLE \`${name}\` RENAME TO \`${table}\`;`)) {
      return previous.tables[name]
    }
  }
}

function changeName(previous: Snapshot, snapshot: Snapshot): string {
  const tables = [
    ...new Set([
      ...Object.keys(previous.tables),
      ...Object.keys(snapshot.tables),
    ]),
  ]
    .filter(
      (name) =>
        JSON.stringify(previous.tables[name]) !==
        JSON.stringify(snapshot.tables[name]),
    )
    .sort()

  const prefix = tables.every((name) => !Object.hasOwn(previous.tables, name))
    ? 'create'
    : 'change'

  const names = tables.map((table) =>
    table
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, ''),
  )

  return `${prefix}_${names.join('_and_')}`
}

function forD1(
  previous: Snapshot,
  snapshot: Snapshot,
  sql: string[],
): string[] {
  rewriteRebuilds(previous, snapshot, sql)

  // Foreign key enforcement cannot be switched off inside D1's batch.
  const statements: string[] = []
  let deferred = false

  for (const query of sql) {
    if (query === 'PRAGMA foreign_keys=ON;') continue

    if (query === 'PRAGMA foreign_keys=OFF;') {
      if (!deferred) statements.push('PRAGMA defer_foreign_keys = true;')

      deferred = true
    } else {
      statements.push(query)
    }
  }

  return statements
}
