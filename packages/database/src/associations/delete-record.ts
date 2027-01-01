import { type SQL, or, sql } from 'drizzle-orm'
import {
  type QueryDatabase,
  type ResultKind,
  objectConnection,
  runBatch,
} from '../connection/index.js'
import { effectFields } from '../fields/index.js'
import {
  RecordNotFound,
  Retirement,
  type Source,
  columnOf,
} from '../records/index.js'
import { type Step, planDeletes } from './plan-deletes.js'
import { RecordHasChildren } from './record-has-children.js'

/**
 * Deletes a record in one transaction with the children that `onDelete` names. The
 * foreign keys stop a delete that would leave other children behind.
 */
export async function deleteRecord(source: Source, id: number): Promise<void> {
  const steps = await planDeletes(source, id)

  const fields = steps.map(({ source }) => effectFields(source.definedFields))
  let results: Readonly<Record<string, unknown>>[][]

  try {
    results = await runBatch(source, (database) =>
      steps.map((step, index) =>
        toQuery(database, step, fields[index]?.keys() ?? []),
      ),
    )

    if (results.at(-1)?.length === 0) throw new RecordNotFound(source.name, id)
  } catch (error) {
    const isRefused =
      error instanceof Error &&
      error.message.includes('FOREIGN KEY constraint failed')

    if (!isRefused) throw error

    throw new RecordHasChildren(source.name, id, { cause: error })
  }

  const removed = new Retirement()

  for (const [index, effects] of fields.entries()) {
    if (effects.size === 0) continue

    for (const row of results[index] ?? []) removed.add(effects, row)
  }

  await removed.remove(objectConnection(source))
}

function toQuery<Kind extends ResultKind>(
  database: QueryDatabase<Kind>,
  { source, ids }: Step,
  fields: Iterable<string>,
) {
  const { table } = source

  const returned = {
    id: table.id,
    ...Object.fromEntries(
      Array.from(fields, (field) => [field, columnOf(source, field)]),
    ),
  }

  const isSelected = (selected: SQL) => sql`${table.id} in (${selected})`

  return database
    .delete(table)
    .where(or(...ids.map(isSelected)))
    .returning(returned)
}
