import { getTableName } from 'drizzle-orm'
import {
  hasOpenObjectTransaction,
  objectConnection,
} from '../connection/index.js'
import { type EffectFields } from '../fields/index.js'
import {
  RecordNotFound,
  Retirement,
  type Source,
  columnOf,
} from '../records/index.js'
import { RecordInvalid, validate } from '../validations/index.js'
import { editsToSave } from './changes.js'
import { snapshot } from './snapshots.js'
import { type SavedRow, insertRow, replaceRow, updateRow } from './write-row.js'

type Values = Readonly<Record<string, unknown>>

export async function saveRecord(
  model: Source,
  saved: SavedRow | undefined,
  values: Values,
  effects: EffectFields,
): Promise<SavedRow> {
  // A check can change a date in place, and that is not an edit.
  const valid = await validate(model, snapshot(values, effects))

  const edits =
    saved === undefined ? valid : editsToSave(saved, values, valid, effects)

  const changed = new Map(
    [...effects].filter(([field]) => Object.hasOwn(edits, field)),
  )

  if (changed.size === 0) {
    return saved === undefined
      ? insertRow(model, edits)
      : updateRow(model, saved, edits)
  }

  const connection = objectConnection(model)
  const table = getTableName(model.table)
  const objectId = connection?.id.toString()
  const staged = new Retirement()
  const prepared = { ...edits }

  try {
    for (const [field, hook] of changed) {
      const value = edits[field]

      if (value === null) continue

      const stored = await hook.prepare(value, {
        objectId,
        table,
        column: columnOf(model, field).name,
        isInTransaction:
          connection !== undefined &&
          hasOpenObjectTransaction(connection.storage),
      })

      prepared[field] = stored
      staged.addValue(hook, stored)
    }
  } catch (error) {
    await staged.remove()
    throw error
  }

  let written: { row: SavedRow; previous?: Values }

  try {
    written =
      saved === undefined
        ? { row: await insertRow(model, prepared) }
        : await replaceRow(model, saved.id, prepared, [...changed.keys()])
  } catch (error) {
    // A lost database response can follow a commit. Leave staged data in place
    // unless the failure tells us that no row can refer to it.
    if (error instanceof RecordInvalid || error instanceof RecordNotFound) {
      await staged.remove()
    }

    throw error
  }

  if (written.previous !== undefined) {
    const replaced = new Retirement()
    replaced.add(changed, written.previous)
    await replaced.remove(connection)
  }

  return written.row
}
