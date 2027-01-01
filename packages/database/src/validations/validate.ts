import { validationMessage } from '@pistonjs/core/messages'
import { getTableColumns } from 'drizzle-orm'
import { type SQLiteTable } from 'drizzle-orm/sqlite-core'
import { type FieldSet, required } from '../fields/index.js'
import { RecordInvalid } from './record-invalid.js'

export interface Validated {
  readonly name: string
  readonly table: SQLiteTable
  readonly definedFields?: FieldSet
}

type Values = Readonly<Record<string, unknown>>

/**
 * Checks a value for every field and returns the values to save. Throws
 * `RecordInvalid` with the errors of all fields together.
 */
export async function validate(
  model: Validated,
  values: Values,
): Promise<Values> {
  const columns = getTableColumns(model.table)
  const valid: Record<string, unknown> = {}
  const errors: Record<string, string[]> = {}

  for (const [field, definition] of Object.entries(model.definedFields ?? {})) {
    const value = values[field]

    if (value === undefined || value === null) {
      if (columns[field]?.notNull) errors[field] = [required]
      else valid[field] = null

      continue
    }

    const type = definition['~effects']?.value ?? definition.toZod()

    const result = await type.safeParseAsync(value, {
      error: validationMessage,
    })

    if (result.success) valid[field] = result.data
    else errors[field] = result.error.issues.map(({ message }) => message)
  }

  if (Object.keys(errors).length > 0) {
    throw new RecordInvalid(model.name, errors)
  }

  return valid
}
