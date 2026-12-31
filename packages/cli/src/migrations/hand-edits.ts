import { type LocalDatabase } from '../database/open-database.js'
import { type Fact, describeTable } from './describe.js'
import { deferForeignKeys, quoted, rebuild, rebuildSql } from './rebuild.js'
import { type Snapshot, own } from './snapshot.js'
import { type Replaced, createTable } from './table-sql.js'

/**
 * Compares a table that the migrations made with the same table made from
 * the snapshot alone. What differs was written by hand, and a rebuild would
 * undo it without an error.
 */
export async function requireNoHandEdits(
  actual: LocalDatabase,
  generated: LocalDatabase,
  previous: Snapshot,
  { name, removedColumns, indexes }: Replaced,
): Promise<void> {
  const table = own(previous.tables, name)

  if (table === undefined) return

  const [facts, expected] = await Promise.all([
    describeTable(actual, name),
    describeTable(generated, name),
  ])

  // The rehearsal names a table that a migration by hand removed.
  if (facts.length === 0) return

  const isAtRisk = ({ kind, name: fact, column }: Fact) =>
    indexes === undefined
      ? column === undefined || !removedColumns.includes(column)
      : kind === 'index' && indexes.includes(fact)

  const added = without(facts, expected).filter(isAtRisk)
  const missing = without(expected, facts).filter(isAtRisk)
  const edits = [...added, ...missing]

  if (edits.length === 0) return

  const names = new Set(
    edits.map((fact) =>
      fact.kind === 'rule' ? fact.name : `${fact.kind} ${fact.name}`,
    ),
  )

  const undo = edits.every(({ sql }) => sql !== undefined)
    ? undoObjects(added, missing)
    : undoTable(name, facts, expected, await createTable(previous, table))

  throw new Error(
    [
      `${name}: This change would undo what a migration changed by hand: ${[...names].join(', ')}.`,
      'Undo it yourself first. Run piston generate migration <name> --empty and put this SQL in the new file.',
      ...undo,
      '',
      'Then generate this change again, and add what you still need to its file.',
    ].join('\n'),
  )
}

/** Drops indexes and triggers made by hand, and makes generated ones again. */
function undoObjects(
  added: readonly Fact[],
  missing: readonly Fact[],
): string[] {
  return [
    '',
    ...added.map(({ kind, name }) => `DROP ${kind.toUpperCase()} \`${name}\`;`),
    ...missing.map(({ sql }) => `${sql};`),
  ]
}

/** Replaces the table with one that is as Piston generated it. */
function undoTable(
  name: string,
  facts: readonly Fact[],
  expected: readonly Fact[],
  create: readonly string[],
): string[] {
  const actualColumns = columnsOf(facts)
  const generatedColumns = columnsOf(expected)

  const kept = generatedColumns.filter((column) =>
    actualColumns.some((other) => isSameName(other, column)),
  )

  const lost = actualColumns.filter(
    (column) => !kept.some((other) => isSameName(other, column)),
  )

  const copies = new Map(kept.map((column) => [column, quoted(column)]))

  return [
    ...(lost.length > 0
      ? [
          `Above it, copy the values of ${lost.join(' and ')} to another table, because this SQL deletes them.`,
        ]
      : []),
    '',
    deferForeignKeys,
    ...rebuildSql([rebuild(name, create, copies)]),
  ]
}

function columnsOf(facts: readonly Fact[]): string[] {
  return facts.filter(({ kind }) => kind === 'column').map(({ name }) => name)
}

/** The facts that the other list does not have. */
function without(facts: readonly Fact[], others: readonly Fact[]): Fact[] {
  return facts.filter(
    (fact) =>
      !others.some(
        (other) =>
          other.kind === fact.kind &&
          other.detail === fact.detail &&
          (fact.kind === 'rule' || isSameName(other.name, fact.name)),
      ),
  )
}

function isSameName(one: string, other: string): boolean {
  return one.toLowerCase() === other.toLowerCase()
}
