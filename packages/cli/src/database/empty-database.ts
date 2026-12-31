import { deferForeignKeys } from '../migrations/rebuild.js'
import { type LocalDatabase } from './open-database.js'

interface SchemaObject {
  readonly type: 'table' | 'view' | 'trigger'
  readonly name: string
}

interface Reference {
  readonly child: string
  readonly parent: string
}

/**
 * Leaves out the tables that SQLite and Cloudflare keep for themselves, such as
 * the shadow tables that go away with their full-text search table.
 */
const ownObjects = `name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
  AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\'
  AND name NOT IN (SELECT name FROM pragma_table_list WHERE type = 'shadow')`

/** Drops every table, view and trigger, or none of them when one fails. */
export async function emptyDatabase(database: LocalDatabase): Promise<void> {
  const { results: objects } = await database
    .prepare(
      `SELECT type, name FROM sqlite_master
       WHERE type IN ('view', 'trigger', 'table') AND ${ownObjects}`,
    )
    .all<SchemaObject>()

  const { results: references } = await database
    .prepare(
      `SELECT owner.name AS child, reference."table" AS parent
       FROM (SELECT name FROM sqlite_master WHERE type = 'table' AND ${ownObjects}) AS owner,
            pragma_foreign_key_list(owner.name) AS reference`,
    )
    .all<Reference>()

  const sequences = await database
    .prepare("SELECT name FROM sqlite_master WHERE name = 'sqlite_sequence'")
    .first()

  const others = objects.filter(({ type }) => type !== 'table')

  const tables = objects
    .filter(({ type }) => type === 'table')
    .map(({ name }) => name)

  const statements = [
    deferForeignKeys,
    ...others.map(({ type, name }) => `DROP ${type} IF EXISTS ${quote(name)}`),
    ...childrenFirst(tables, references).map(
      (name) => `DROP TABLE ${quote(name)}`,
    ),
    ...(sequences === null ? [] : ['DELETE FROM sqlite_sequence']),
  ]

  await database.batch(statements.map((sql) => database.prepare(sql)))
}

/**
 * Dropping a parent also deletes its children's rows, which fails when another
 * parent of those children is already gone. Only tables that refer to each
 * other in several circles have no order that works.
 */
function childrenFirst(
  tables: readonly string[],
  references: readonly Reference[],
): readonly string[] {
  const ordered = new Set<string>()
  const visited = new Set<string>()

  function visit(table: string): void {
    if (visited.has(table)) return

    visited.add(table)

    for (const { child, parent } of references) {
      if (sameName(parent, table)) visit(child)
    }

    ordered.add(table)
  }

  tables.forEach(visit)

  return [...ordered]
}

/** SQLite ignores the case of ASCII letters in names. */
function sameName(one: string, other: string): boolean {
  return one.toLowerCase() === other.toLowerCase()
}

function quote(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`
}
