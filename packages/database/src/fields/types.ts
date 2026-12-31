import {
  type SQLiteBooleanBuilderInitial,
  type SQLiteIntegerBuilderInitial,
  type SQLiteRealBuilderInitial,
  type SQLiteTextBuilderInitial,
  type SQLiteTimestampBuilderInitial,
  integer as integerColumn,
  real as realColumn,
  text as textColumn,
} from 'drizzle-orm/sqlite-core'
import * as z from 'zod'
import { Field } from './field.js'

type Text = SQLiteTextBuilderInitial<
  '',
  [string, ...string[]],
  number | undefined
>

/** A short text, such as a title. */
export function string(): Field<Text> {
  return new Field((column) => textColumn(column), { type: z.string() })
}

/** A long text, such as the body of an article. */
export function text(): Field<Text> {
  return new Field((column) => textColumn(column), { type: z.string() })
}

/** A whole number. */
export function integer(): Field<SQLiteIntegerBuilderInitial<''>> {
  return new Field((column) => integerColumn(column), { type: z.int() })
}

/** A number with decimals. */
export function float(): Field<SQLiteRealBuilderInitial<''>> {
  return new Field((column) => realColumn(column), { type: z.number() })
}

/** True or false. */
export function boolean(): Field<SQLiteBooleanBuilderInitial<''>> {
  return new Field((column) => integerColumn(column, { mode: 'boolean' }), {
    type: z.boolean(),
  })
}

/** A moment in time, as a `Date`. D1 stores it in milliseconds. */
export function datetime(): Field<SQLiteTimestampBuilderInitial<''>> {
  return new Field(
    (column) => integerColumn(column, { mode: 'timestamp_ms' }),
    { type: z.date() },
  )
}
