import { type Column, getTableColumns } from 'drizzle-orm'
import { type FieldSet } from '../fields/index.js'
import { type ModelTable } from './table.js'

/** Makes a record from a row. A symbol keeps it out of an application's way. */
export const loadRow = Symbol('loadRow')

/**
 * What a query and an association need from a model class. It leaves out
 * `where()`, `find()` and `first()`, because an application can override them.
 */
export interface Source {
  readonly name: string
  readonly prototype: object
  readonly table: ModelTable<FieldSet>
  readonly definedParents?: Readonly<
    Record<string, { readonly model: () => Source }>
  >
  [loadRow](row: Record<string, unknown> & { id: number }): object
}

export function columnOf(source: Source, field: string): Column {
  const columns: Record<string, Column> = getTableColumns(source.table)
  const column = Object.hasOwn(columns, field) ? columns[field] : undefined

  if (column === undefined) {
    throw new Error(`${source.name} has no field named ${field}.`)
  }

  return column
}
