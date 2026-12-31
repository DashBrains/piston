/** Lets rows refer to a missing table until the migration ends. */
export const deferForeignKeys = 'PRAGMA defer_foreign_keys = true;'

/**
 * The steps that replace a table. A migration that rebuilds several tables
 * runs each step for all of them before the next. A new ON DELETE rule would
 * otherwise act on rows when a later step drops the table that they refer to.
 */
export interface Rebuild {
  readonly takeOut: readonly string[]
  readonly create: readonly string[]
  readonly putBack: readonly string[]
}

/**
 * Replaces a table with a new one. `create` holds its CREATE TABLE and
 * CREATE INDEX statements, and `copies` the value of each column that it keeps.
 * The indexes come before the rows, because a foreign key can need a unique one.
 *
 * The rows go out and back in, because only an insert into the table with
 * the final name makes the references of its children valid again. The rows in
 * `sqlite_sequence` keep the IDs of deleted records from being used again.
 */
export function rebuild(
  name: string,
  create: readonly string[],
  copies: ReadonlyMap<string, string>,
): Rebuild {
  const old = `__old_${name}`
  const columns = [...copies.keys()].map(quoted).join(', ')
  const values = [...copies.values()].join(', ')

  return {
    takeOut: [
      `CREATE TABLE \`${old}\` AS SELECT * FROM \`${name}\`;`,
      `UPDATE sqlite_sequence SET name = ${text(old)} WHERE name = ${text(name)} COLLATE NOCASE;`,
      `DROP TABLE \`${name}\`;`,
    ],
    create,
    putBack: [
      `INSERT INTO \`${name}\` (${columns}) SELECT ${values} FROM \`${old}\`;`,
      `DELETE FROM sqlite_sequence WHERE name = ${text(name)};`,
      `UPDATE sqlite_sequence SET name = ${text(name)} WHERE name = ${text(old)};`,
      `DROP TABLE \`${old}\`;`,
    ],
  }
}

/**
 * Joins the steps of all rebuilds. New tables come after the old ones are gone,
 * because their ON DELETE rules would act when a table is dropped.
 */
export function rebuildSql(
  rebuilds: readonly Rebuild[],
  newTables: readonly string[] = [],
): string[] {
  return [
    ...rebuilds.flatMap(({ takeOut }) => takeOut),
    ...newTables,
    ...rebuilds.flatMap(({ create }) => create),
    ...rebuilds.flatMap(({ putBack }) => putBack),
  ]
}

/** SQLite would read a name in double quotes that is not a column as a text. */
export function quoted(column: string): string {
  return `\`${column}\``
}

function text(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}
