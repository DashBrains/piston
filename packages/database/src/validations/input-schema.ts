import { getTableColumns } from 'drizzle-orm'
import { type ZodObject, type ZodType, object } from 'zod'
import { type Validated } from './validate.js'

/**
 * Builds the Zod type of the named fields as a request sends them. A new record
 * needs its required fields, and a change can leave out any field.
 */
export function inputSchema(
  model: Validated,
  fields: readonly string[],
  purpose: 'change' | 'new',
): ZodObject {
  const columns = getTableColumns(model.table)
  const { definedFields = {} } = model
  const shape: Record<string, ZodType> = {}

  for (const field of fields) {
    const definition = Object.hasOwn(definedFields, field)
      ? definedFields[field]
      : undefined

    if (definition === undefined) {
      throw new Error(`${model.name} has no field named ${field}.`)
    }

    const type = definition.toZod()
    const { notNull = false, hasDefault = false } = columns[field] ?? {}

    if (!notNull) shape[field] = type.nullish()
    else if (purpose === 'new' && !hasDefault) shape[field] = type
    // Unlike optional(), it does not treat an empty text as a field left out.
    else if (purpose === 'change' || definition.isRequiredText)
      shape[field] = type.exactOptional()
    else shape[field] = type.optional()
  }

  return object(shape)
}
