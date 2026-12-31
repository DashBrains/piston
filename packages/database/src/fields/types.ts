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
import { Field } from './field.js'

type Text = SQLiteTextBuilderInitial<
  '',
  [string, ...string[]],
  number | undefined
>

/** A short text, such as a title. */
export function string(): Field<Text> {
  return new Field((column) => textColumn(column))
}

/** A long text, such as the body of an article. */
export function text(): Field<Text> {
  return new Field((column) => textColumn(column))
}

/** A whole number. */
export function integer(): Field<SQLiteIntegerBuilderInitial<''>> {
  return new Field((column) => integerColumn(column))
}

/** A number with decimals. */
export function float(): Field<SQLiteRealBuilderInitial<''>> {
  return new Field((column) => realColumn(column))
}

/** True or false. */
export function boolean(): Field<SQLiteBooleanBuilderInitial<''>> {
  return new Field((column) => integerColumn(column, { mode: 'boolean' }))
}

/** A moment in time, as a `Date`. D1 stores it in milliseconds. */
export function datetime(): Field<SQLiteTimestampBuilderInitial<''>> {
  return new Field((column) => integerColumn(column, { mode: 'timestamp_ms' }))
}
