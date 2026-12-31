import {
  type BuildColumns,
  type HasDefault,
  type IsPrimaryKey,
  type NotNull,
} from 'drizzle-orm'
import {
  type SQLiteColumnBuilderBase,
  type SQLiteIntegerBuilderInitial,
  type SQLiteTableWithColumns,
  type SQLiteTimestampBuilderInitial,
  integer,
  sqliteTable,
} from 'drizzle-orm/sqlite-core'
import { type FieldSet } from '../fields/index.js'
import { columnName } from './names.js'

type Id = IsPrimaryKey<NotNull<HasDefault<SQLiteIntegerBuilderInitial<''>>>>
type Timestamp = NotNull<HasDefault<SQLiteTimestampBuilderInitial<''>>>

type Columns<F extends FieldSet> = { [K in keyof F]: F[K]['_'] } & {
  id: Id
  createdAt: Timestamp
  updatedAt: Timestamp
}

/** The Drizzle table of a model with these fields. */
export type ModelTable<F extends FieldSet> = SQLiteTableWithColumns<{
  name: string
  schema: undefined
  columns: BuildColumns<string, Columns<F>, 'sqlite'>
  dialect: 'sqlite'
}>

/** Fields that every model has. Piston sets them. */
export const ownFields = ['id', 'createdAt', 'updatedAt'] as const

export function buildTable(
  name: string,
  fields: FieldSet,
): ModelTable<FieldSet> {
  const columns: Record<string, SQLiteColumnBuilderBase> = {
    // Without autoincrement, SQLite can give a new record a deleted one's ID.
    id: integer('id').primaryKey({ autoIncrement: true }),
  }

  const names = new Map<string, string>(
    ownFields.map((field) => [columnName(field), field]),
  )

  for (const [field, definition] of Object.entries(fields)) {
    const column = columnName(field)
    const existing = names.get(column)

    if (existing !== undefined) {
      throw new Error(
        `Fields ${existing} and ${field} both use column ${column} in ${name}.`,
      )
    }

    names.set(column, field)
    columns[field] = definition.toColumn(column)
  }

  const now = (): Date => new Date()

  const timestamp = (column: string) =>
    integer(column, { mode: 'timestamp_ms' }).notNull().$defaultFn(now)

  columns.createdAt = timestamp('created_at')
  columns.updatedAt = timestamp('updated_at').$onUpdateFn(now)

  return sqliteTable(name, columns) as unknown as ModelTable<FieldSet>
}
