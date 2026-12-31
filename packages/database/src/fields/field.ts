import { type HasDefault, type NotNull, sql } from 'drizzle-orm'
import {
  type SQLiteColumnBuilder,
  type SQLiteColumnBuilderBase,
} from 'drizzle-orm/sqlite-core'

// Each column type has its own builder, and only `any` accepts them all.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyBuilder = SQLiteColumnBuilder<any, any> & SQLiteColumnBuilderBase
type Build = (column: string) => AnyBuilder

/** One field of a model. Each method returns a new field with one more rule. */
export class Field<B extends SQLiteColumnBuilderBase> {
  /** Exists only for TypeScript and is undefined when the code runs. */
  declare readonly _: B

  readonly #build: Build

  constructor(build: Build) {
    this.#build = build
  }

  /** Rejects null and a record that leaves this field out. */
  required(): Field<NotNull<B>> {
    return new Field((column) => this.#build(column).notNull())
  }

  /** Rejects a value that another record already has. */
  unique(): Field<B> {
    return new Field((column) => this.#build(column).unique())
  }

  /**
   * Sets the value of a new record that leaves this field out. The field is
   * then never null. A function runs once for each record.
   */
  default(
    value: B['_']['data'] | (() => B['_']['data']),
  ): Field<NotNull<HasDefault<B>>> {
    if (value instanceof Date && Number.isNaN(value.getTime())) {
      throw new TypeError('A default must be a valid date.')
    }

    return new Field((column) => {
      const builder = this.#build(column).notNull()

      if (typeof value === 'function') {
        return builder.$defaultFn(value as () => unknown)
      }

      // Drizzle Kit would write a date into the migration as text.
      return builder.default(
        value instanceof Date ? sql.raw(String(value.getTime())) : value,
      )
    })
  }

  /** Builds the Drizzle column with the given name in the database. */
  toColumn(column: string): AnyBuilder {
    return this.#build(column)
  }
}

// Only `any` accepts a field of every column type.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyField = Field<any>

export type FieldSet = Readonly<Record<string, AnyField>>
