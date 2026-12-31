import { type SQL, or, sql } from 'drizzle-orm'
import { type Database, runQuery } from '../connection/index.js'
import { RecordNotFound, type Source } from '../records/index.js'
import { type Step, planDeletes } from './plan-deletes.js'
import { RecordHasChildren } from './record-has-children.js'

type Delete = ReturnType<typeof toQuery>

/**
 * Deletes a record in one batch with the children that `onDelete` names. The
 * foreign keys stop a delete that would leave other children behind.
 */
export async function deleteRecord(source: Source, id: number): Promise<void> {
  const steps = await planDeletes(source, id)

  try {
    const results = await runQuery((database) => {
      const queries = steps.map((step) => toQuery(database, step))

      // The record itself is always the last step.
      return database.batch(queries as [Delete, ...Delete[]])
    })

    if (results.at(-1)?.length === 0) throw new RecordNotFound(source.name, id)
  } catch (error) {
    const isRefused =
      error instanceof Error &&
      error.message.includes('FOREIGN KEY constraint failed')

    if (!isRefused) throw error

    throw new RecordHasChildren(source.name, id, { cause: error })
  }
}

function toQuery(database: Database, { source: { table }, ids }: Step) {
  const isSelected = (selected: SQL) => sql`${table.id} in (${selected})`

  return database
    .delete(table)
    .where(or(...ids.map(isSelected)))
    .returning({ id: table.id })
}
