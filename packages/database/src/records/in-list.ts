import { type Column, type SQL, sql } from 'drizzle-orm'

/**
 * Matches a column that holds one of the values. D1 and Durable Object SQLite allow 100
 * parameters in a query. This list takes one.
 */
export function inList(column: Column, values: readonly unknown[]): SQL {
  const stored = values.map((value) => column.mapToDriverValue(value))

  return sql`${column} in (select value from json_each(${JSON.stringify(stored)}))`
}
