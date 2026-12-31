import {
  type Column,
  type SQL,
  eq,
  gt,
  gte,
  isNotNull,
  isNull,
  lt,
  lte,
  sql,
} from 'drizzle-orm'
import { inList } from '../records/index.js'

interface Operator<T> {
  /** Any other value. Like `!==`, it includes empty fields. */
  readonly not: T | readonly NonNullable<T>[]
  readonly gt: Comparable<T>
  readonly gte: Comparable<T>
  readonly lt: Comparable<T>
  readonly lte: Comparable<T>
}

/** True is not greater than false, and nothing is greater than null. */
type Comparable<T> = Exclude<T, boolean | null>

/** One operator or more. */
type Operators<T> = {
  [K in keyof Operator<T>]: Pick<Operator<T>, K> & Partial<Operator<T>>
}[keyof Operator<T>]

/** What each field must equal. A list accepts any of its values. */
export type Filter<Row> = {
  readonly [K in keyof Row]?:
    Row[K] | readonly NonNullable<Row[K]>[] | Operators<Row[K]>
}

type Build = (column: Column, value: unknown) => SQL

const operators: Readonly<Record<string, Build>> = {
  not: differs,
  gt,
  gte,
  lt,
  lte,
}

/** Builds the SQL conditions for one field of a filter. */
export function conditionsFor(
  field: string,
  column: Column,
  filter: unknown,
): SQL[] {
  if (!isOperators(filter)) {
    requireValue(field, filter)

    return [matches(column, filter)]
  }

  const entries = Object.entries(filter)

  if (entries.length === 0) {
    throw new Error(
      `The filter for ${field} is empty. Give it a value or an operator.`,
    )
  }

  return entries.map(([name, value]) => {
    const operator = Object.hasOwn(operators, name)
      ? operators[name]
      : undefined

    if (operator === undefined) {
      throw new Error(
        `where() has no operator named ${name}. Use ${Object.keys(operators).join(', ')}, give a list to match any of its values, or pass a Drizzle condition.`,
      )
    }

    requireValue(field, value)

    return operator(column, value)
  })
}

function matches(column: Column, value: unknown): SQL {
  if (value === null) return isNull(column)
  if (Array.isArray(value)) return inList(column, value)

  return eq(column, value)
}

/** SQL treats an empty field as neither equal nor different, unlike this. */
function differs(column: Column, value: unknown): SQL {
  if (value === null) return isNotNull(column)

  if (Array.isArray(value)) {
    return sql`(${column} is null or not ${inList(column, value)})`
  }

  return sql`${column} is not ${sql.param(value, column)}`
}

/** Stops a value that would match other records than the filter says. */
function requireValue(field: string, value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) requireListed(field, item)

    return
  }

  if (value === undefined) {
    throw new Error(
      `The filter for ${field} is undefined. Use null to find empty fields.`,
    )
  }

  // JSON and D1 turn these into null.
  const number = value instanceof Date ? value.getTime() : value

  if (typeof number === 'number' && !Number.isFinite(number)) {
    throw new Error(`The filter for ${field} cannot use ${String(value)}.`)
  }
}

function requireListed(field: string, item: unknown): void {
  if (item === null || item === undefined) {
    throw new Error(
      `A list for ${field} cannot hold ${item}. Use a second query for the empty ones.`,
    )
  }

  requireValue(field, item)
}

function isOperators(filter: unknown): filter is object {
  return (
    typeof filter === 'object' &&
    filter !== null &&
    !Array.isArray(filter) &&
    !(filter instanceof Date)
  )
}
