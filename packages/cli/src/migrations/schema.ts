import { generateSQLiteMigration } from 'drizzle-kit/api'
import { rewriteRebuilds } from './rebuild.js'
import { rehearse } from './rehearse.js'
import {
  type Snapshot,
  ownTable,
  readSnapshot,
  schemaFile,
  snapshotOf,
} from './snapshot.js'

/** Compares the models' tables with what the migrations add up to. */
export async function schemaChanges(
  root: string,
  tables: Readonly<Record<string, unknown>>,
): Promise<{ name: string; sql: readonly string[]; snapshot: Snapshot }> {
  const previous = await readSnapshot(root)
  const snapshot = await snapshotOf(tables)

  requireTerminalForRenames(previous, snapshot)

  const generated = await generateSql(previous, snapshot)
  const changes = rewriteRebuilds(previous, snapshot, generated)

  if (changes.rebuilt.length > 0) await rehearse(root, previous, changes)

  return { name: changeName(previous, snapshot), sql: changes.sql, snapshot }
}

async function generateSql(
  previous: Snapshot,
  snapshot: Snapshot,
): Promise<string[]> {
  try {
    const sql = await generateSQLiteMigration(previous, snapshot)

    return sql.map((statement) => statement.trim())
  } catch (cause) {
    throw new Error(`${schemaFile}: ${String(cause)}`, { cause })
  }
}

/** Without a terminal, Drizzle Kit cannot ask whether a name changed. */
function requireTerminalForRenames(
  previous: Snapshot,
  snapshot: Snapshot,
): void {
  if (process.stdin.isTTY && process.stdout.isTTY) return

  requireOneDirection(schemaFile, previous.tables, snapshot.tables)

  for (const [table, current] of Object.entries(snapshot.tables)) {
    const before = ownTable(previous, table)

    if (before) requireOneDirection(table, before.columns, current.columns)
  }
}

function requireOneDirection(
  subject: string,
  before: object,
  after: object,
): void {
  const isAdded = Object.keys(after).some(
    (name) => !Object.hasOwn(before, name),
  )

  const isRemoved = Object.keys(before).some(
    (name) => !Object.hasOwn(after, name),
  )

  if (!isAdded || !isRemoved) return

  throw new Error(
    `${subject}: Run piston generate migration in a terminal to confirm whether a name changed.`,
  )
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
        JSON.stringify(ownTable(previous, name)) !==
        JSON.stringify(ownTable(snapshot, name)),
    )
    .sort()

  const isNew = changed.every((name) => ownTable(previous, name) === undefined)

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
