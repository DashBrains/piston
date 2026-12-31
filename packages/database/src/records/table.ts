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
  index,
  integer,
  sqliteTable,
} from 'drizzle-orm/sqlite-core'
import { type FieldSet } from '../fields/index.js'
import { columnName, foreignKeyOf, tableName } from './names.js'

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

/** What a base class knows about the row of each of its models. */
export interface OwnRow {
  readonly id: number
  readonly createdAt: Date
  readonly updatedAt: Date
}

export function isOwnField(field: string): boolean {
  return (ownFields as readonly string[]).includes(field)
}

interface TableSource {
  readonly name: string
  readonly tableName?: string
  readonly definedFields?: FieldSet
  readonly definedParents?: Readonly<Record<string, unknown>>
}

const tables = new WeakMap<TableSource, ModelTable<FieldSet>>()

/**
 * Builds the table of a model on first use, because the class has no name yet
 * when `fields()` runs.
 */
export function tableOf(model: TableSource): ModelTable<FieldSet> {
  const known = tables.get(model)

  if (known) return known

  if (model.definedFields === undefined) {
    throw new Error(
      `${model.name} has no fields. Extend ApplicationModel.fields({ … }) to give it some.`,
    )
  }

  if (Object.hasOwn(model, 'definedFields')) {
    throw new Error(
      'A model needs a class of its own. Write "export class Post extends ApplicationModel.fields({ … }) {}".',
    )
  }

  const table = buildTable(
    model.tableName ?? tableName(model.name),
    model.definedFields,
    Object.keys(model.definedParents ?? {}).map(foreignKeyOf),
  )

  tables.set(model, table)

  return table
}

function buildTable(
  name: string,
  fields: FieldSet,
  foreignKeys: readonly string[],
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

  const table = sqliteTable(name, columns, (built) =>
    // SQLite does not index a foreign key, so it would read every child to find
    // those of one parent. A unique field already has an index.
    Object.entries(built)
      .filter(
        ([field, { isUnique }]) => foreignKeys.includes(field) && !isUnique,
      )
      .map(([, column]) => index(`${name}_${column.name}_index`).on(column)),
  )

  return table as unknown as ModelTable<FieldSet>
}
