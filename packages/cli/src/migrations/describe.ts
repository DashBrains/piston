import { type LocalDatabase } from '../database/open-database.js'

/** One thing that a database knows about a table. */
export interface Fact {
  readonly kind: 'column' | 'foreign key' | 'rule' | 'index' | 'trigger'
  readonly name: string
  /** What must be the same in two databases, without quotes and case. */
  readonly detail: string
  /** The type of a column. */
  readonly type?: string
  /** The column that the fact goes away with, if there is one. */
  readonly column?: string | undefined
  /** The statement that makes an index or a trigger. */
  readonly sql?: string
}

/** Lists what a table has. Hand edits show up when two databases differ. */
export async function describeTable(
  database: LocalDatabase,
  table: string,
): Promise<Fact[]> {
  const [columns, foreignKeys, objects] = await database.batch(
    [
      `SELECT name, type, json_array("notnull", dflt_value, pk, hidden) AS rest
      FROM pragma_table_xinfo(?)`,
      `SELECT group_concat("from") AS name, "from" AS "column", json_array(
        "table", group_concat("to"), on_update, on_delete, "match") AS target
      FROM pragma_foreign_key_list(?) GROUP BY id`,
      `SELECT type AS kind, name, sql FROM sqlite_master
      WHERE tbl_name = ? COLLATE NOCASE AND sql IS NOT NULL`,
    ].map((sql) => database.prepare(sql).bind(table)),
  )

  return [
    ...rowsOf<ColumnRow>(columns).map(({ name, type, rest }) => ({
      kind: 'column' as const,
      name,
      detail: `${type.toLowerCase()} ${rest}`,
      type: type.toLowerCase(),
      column: name,
    })),
    ...rowsOf<ForeignKeyRow>(foreignKeys).map(({ name, column, target }) => ({
      kind: 'foreign key' as const,
      name,
      detail: target.toLowerCase(),
      column,
    })),
    ...rowsOf<ObjectRow>(objects).flatMap(({ kind, name, sql }): Fact[] =>
      kind === 'table'
        ? rulesIn(sql)
        : [{ kind, name, detail: tokensOf(sql).map(plain).join(' '), sql }],
    ),
  ]
}

type ColumnRow = Readonly<Record<'name' | 'type' | 'rest', string>>
type ForeignKeyRow = Readonly<Record<'name' | 'column' | 'target', string>>
interface ObjectRow {
  readonly kind: 'table' | 'index' | 'trigger'
  readonly name: string
  readonly sql: string
}

function rowsOf<Row>(result: { results: unknown[] } | undefined): Row[] {
  return (result?.results ?? []) as Row[]
}

/** What the pragmas leave out. Piston and Drizzle Kit quote names. */
const ruleWords = new Set([
  'AS',
  'AUTOINCREMENT',
  'CHECK',
  'COLLATE',
  'CONFLICT',
  'DEFERRABLE',
  'GENERATED',
  'STRICT',
  'UNIQUE',
  'WITHOUT',
])

const tableRuleWords = new Set([
  'CHECK',
  'CONSTRAINT',
  'FOREIGN',
  'PRIMARY',
  'UNIQUE',
])

/** Finds rules such as CHECK and COLLATE in a CREATE TABLE statement. */
function rulesIn(sql: string): Fact[] {
  const tokens = tokensOf(sql)
  const body = tokens.indexOf('(')
  const facts: Fact[] = []

  for (const { part, isOption } of partsOf(tokens.slice(body))) {
    const [first = ''] = part
    const isColumn = !isOption && !tableRuleWords.has(first.toUpperCase())
    const start = isColumn ? 1 : 0

    const index = part.findIndex(
      (token, at) => at >= start && ruleWords.has(token.toUpperCase()),
    )

    if (index === -1) continue

    const rule = part.slice(isColumn ? index : 0)
    const column = isColumn ? unquoted(first) : undefined

    facts.push({
      kind: 'rule',
      name: [...(column === undefined ? [] : [column]), ...rule].join(' '),
      detail: rule.map(plain).join(' '),
      column,
    })
  }

  return facts
}

/** Splits a table body at its outer commas, and then the options after it. */
function partsOf(
  tokens: readonly string[],
): { part: string[]; isOption: boolean }[] {
  const parts: { part: string[]; isOption: boolean }[] = []
  let part: string[] = []
  let depth = 0

  for (const token of tokens) {
    if (token === ')') depth -= 1

    if (depth === 0 ? token === ')' : depth === 1 && token === ',') {
      parts.push({ part, isOption: false })
      part = []
    } else if (depth > 0 || token !== '(') {
      part.push(token)
    }

    if (token === '(') depth += 1
  }

  return [...parts, { part, isOption: true }]
}

const token =
  /--[^\n]*|\/\*[^]*?\*\/|'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]|[\p{L}\p{N}_$]+|\S/gu

function tokensOf(sql: string): string[] {
  return (sql.match(token) ?? []).filter((part) => !/^(--|\/\*)/.test(part))
}

/** SQLite changes the quotes of a name when it renames it. */
function plain(part: string): string {
  return part.startsWith("'") ? part : unquoted(part).toLowerCase()
}

function unquoted(part: string): string {
  return /^["`[]./.test(part) ? part.slice(1, -1) : part
}
