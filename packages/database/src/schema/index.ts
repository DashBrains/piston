import { type SQLiteTable, getTableConfig } from 'drizzle-orm/sqlite-core'
import { Model } from '../models/index.js'

/** Collects the tables of every model among the given classes. */
export function tablesOf(
  classes: Readonly<Record<string, unknown>>,
): Record<string, SQLiteTable> {
  const tables = new Map<string, SQLiteTable>()
  const owners = new Map<string, string>()

  for (const value of Object.values(classes)) {
    if (!isModelWithFields(value)) continue

    const { table } = value
    const { name } = getTableConfig(table)

    const owner = owners.get(name)

    if (owner !== undefined) {
      throw new Error(
        `${owner} and ${value.name} both use the table ${name}. Set "static tableName" on one of them.`,
      )
    }

    owners.set(name, value.name)
    tables.set(name, table)
  }

  return Object.fromEntries(tables)
}

function isModelWithFields(value: unknown): value is typeof Model {
  return (
    typeof value === 'function' &&
    value.prototype instanceof Model &&
    (value as typeof Model).definedFields !== undefined
  )
}
