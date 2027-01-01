import { eq } from 'drizzle-orm'
import { runBatch, runQuery } from '../connection/index.js'
import { RecordNotFound, type Source, columnOf } from '../records/index.js'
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

/** Reads the previous values in the same transaction as the update. */
export async function replaceRow(
  model: Source,
  id: number,
  edits: Values,
  fields: readonly string[],
): Promise<{ row: SavedRow; previous?: Values }> {
  const { table } = model

  const columns = Object.fromEntries(
    fields.map((field) => [field, columnOf(model, field)]),
  )

  const selected = eq(table.id, id)

  const write = runBatch<Values>(model, (database) => [
    database.select(columns).from(table).where(selected),
    database
      .update(table)
      .set(edits as never)
      .where(selected)
      .returning(),
  ])

  const [[previous] = [], [row] = []] = await reportConstraints(
    model,
    edits,
    write,
  )

  if (row === undefined) throw new RecordNotFound(model.name, id)

  return { row: row as SavedRow, ...(previous !== undefined && { previous }) }
}
