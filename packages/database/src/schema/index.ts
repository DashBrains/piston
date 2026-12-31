import { type SQLiteTable, getTableConfig } from 'drizzle-orm/sqlite-core'
import { Model } from '../models/index.js'

/** Collects the tables of every model among the given classes. */
export function tablesOf(
  classes: Readonly<Record<string, unknown>>,
): Record<string, SQLiteTable> {
  const tables: Record<string, SQLiteTable> = {}

  for (const value of Object.values(classes)) {
    if (!isModelWithFields(value)) continue

    const { name } = getTableConfig(value.table)

    if (tables[name] !== undefined) {
      throw new Error(
        `Two models use the table ${name}. Set "static tableName" on ${value.name}.`,
      )
    }

    tables[name] = value.table
  }

  return tables
}

function isModelWithFields(value: unknown): value is typeof Model {
  return (
    typeof value === 'function' &&
    value.prototype instanceof Model &&
    (value as typeof Model).definedFields !== undefined
  )
}
