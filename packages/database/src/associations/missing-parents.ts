import { eq } from 'drizzle-orm'
import { type Source, findRecords, foreignKeyOf } from '../records/index.js'

/** Returns the foreign keys among these values whose parent does not exist. */
export async function missingParents(
  source: Source,
  values: Readonly<Record<string, unknown>>,
): Promise<string[]> {
  const parents = Object.entries(source.definedParents ?? {})

  const found = await Promise.all(
    parents.map(async ([name, { model }]) => {
      const foreignKey = foreignKeyOf(name)
      const id = values[foreignKey]

      if (typeof id !== 'number') return []

      const parent = model()

      const records = await findRecords(parent, {
        conditions: [eq(parent.table.id, id)],
      })

      return records.length === 0 ? [foreignKey] : []
    }),
  )

  return found.flat()
}
