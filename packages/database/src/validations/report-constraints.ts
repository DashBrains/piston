import { getTableColumns } from 'drizzle-orm'
import { type SQLiteTable, getTableConfig } from 'drizzle-orm/sqlite-core'
import { missingParents } from '../associations/index.js'
import { type Source } from '../records/index.js'
import { RecordInvalid } from './record-invalid.js'

/**
 * Turns a unique or foreign key violation into `RecordInvalid` for its fields.
 * SQLite finds it during the write, so two requests cannot both save the same
 * value.
 */
export async function reportConstraints<T>(
  model: Source,
  values: Readonly<Record<string, unknown>>,
  write: PromiseLike<T>,
): Promise<T> {
  try {
    return await write
  } catch (error) {
    const isBroken =
      error instanceof Error &&
      /(FOREIGN KEY|UNIQUE) constraint failed/.test(error.message)

    if (!isBroken) throw error

    const duplicates = duplicateFields(model.table, error.message)

    // SQLite does not say which foreign key it means.
    const missing =
      duplicates.length === 0 ? await missingParents(model, values) : []

    const errors = Object.fromEntries([
      ...duplicates.map((field) => [field, ['Already taken']]),
      ...missing.map((field) => [field, ['Does not exist']]),
    ])

    if (Object.keys(errors).length === 0) throw error

    throw new RecordInvalid(model.name, errors, { cause: error })
  }
}

/** SQLite lists the columns, as in `UNIQUE constraint failed: feeds.url`. */
function duplicateFields(table: SQLiteTable, message: string): string[] {
  const [, list = ''] =
    /UNIQUE constraint failed: (.*?)(?:: SQLITE_|$)/.exec(message) ?? []

  const { name } = getTableConfig(table)
  const duplicates = list.split(', ')

  return Object.entries(getTableColumns(table))
    .filter(([, column]) => duplicates.includes(`${name}.${column.name}`))
    .map(([field]) => field)
}
