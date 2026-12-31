import { eq } from 'drizzle-orm'
import { runQuery } from '../connection/index.js'
import { RecordNotFound, type Source } from '../records/index.js'
import { reportConstraints } from '../validations/index.js'

type Values = Readonly<Record<string, unknown>>
export type SavedRow = Record<string, unknown> & { id: number }

/** Inserts a row and returns it as it was stored. */
export async function insertRow(
  model: Source,
  values: Values,
): Promise<SavedRow> {
  const write = runQuery(model, (database) =>
    database
      .insert(model.table)
      .values(values as never)
      .returning(),
  )

  const [row] = await reportConstraints(model, values, write)

  if (row === undefined) {
    throw new Error(`${model.name} insert did not return a record.`)
  }

  // Drizzle's dynamic column map drops the known ID type from returning().
  return row as SavedRow
}

/** Writes the edits to the saved row and returns the new one. */
export async function updateRow(
  model: Source,
  saved: SavedRow,
  edits: Values,
): Promise<SavedRow> {
  // A check can turn an edit back into the saved value.
  if (Object.keys(edits).length === 0) return saved

  const { table } = model

  const write = runQuery(model, (database) =>
    database
      .update(table)
      .set(edits as never)
      .where(eq(table.id, saved.id))
      .returning(),
  )

  const [row] = await reportConstraints(model, edits, write)

  if (row === undefined) throw new RecordNotFound(model.name, saved.id)

  return row as SavedRow
}
