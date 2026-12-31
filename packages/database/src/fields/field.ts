import { type $Type, type HasDefault, type NotNull, sql } from 'drizzle-orm'
import {
  type SQLiteColumnBuilder,
  type SQLiteColumnBuilderBase,
} from 'drizzle-orm/sqlite-core'
import { type ZodNumber, type ZodString, type ZodType } from 'zod'

// Each column type has its own builder, and only `any` accepts them all.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyBuilder = SQLiteColumnBuilder<any, any> & SQLiteColumnBuilderBase
type Build = (column: string) => AnyBuilder

interface Rules {
  /** Checks the kind of value. */
  readonly type: ZodType
  /** The same type with what `min()` and `max()` add. */
  readonly limited?: ZodType
  /** The Zod types that `check()` adds. */
  readonly checks?: readonly ZodType[]
  /** What `default()` sets. */
  readonly initial?: unknown
  readonly hidden?: boolean
}

/** The type of a value, which `check()` can make narrower than the column's. */
type Data<B extends SQLiteColumnBuilderBase> = B['_'] extends {
  $type: infer T
}
  ? T
  : B['_']['data']

/** Only a text or a number has a limit. */
type Limit<B extends SQLiteColumnBuilderBase> =
  Data<B> extends number | string ? number : never

/** One field of a model. Each method returns a new field with one more rule. */
export class Field<B extends SQLiteColumnBuilderBase> {
  /** Exists only for TypeScript and is undefined when the code runs. */
  declare readonly _: B

  readonly #build: Build
  readonly #rules: Rules

  constructor(build: Build, rules: Rules) {
    this.#build = build
    this.#rules = rules
  }

  /** Rejects null and a record that leaves this field out. */
  required(): Field<NotNull<B>> {
    return this.#withColumn((builder) => builder.notNull())
  }

  /** Rejects a value that another record already has. */
  unique(): Field<B> {
    return this.#withColumn((builder) => builder.unique())
  }

  /** Sets the lowest number, or the lowest number of characters in a text. */
  min(limit: Limit<B>): Field<B> {
    return this.#withLimit((type) => type.min(limit))
  }

  /** Sets the highest number, or the highest number of characters in a text. */
  max(limit: Limit<B>): Field<B> {
    return this.#withLimit((type) => type.max(limit))
  }

  /**
   * Adds a Zod type that a value must match. The field gets the Zod type's
   * output, so `z.enum(['draft', 'published'])` narrows it to those two texts
   * and `z.email().toLowerCase()` saves the address in lower case.
   *
   * The Zod type must accept its own output, because every save checks the
   * whole record. Only a field that changed gets the output, and `min()` and
   * `max()` apply to it.
   */
  check<T extends Data<B>>(type: ZodType<T>): Field<$Type<B, T>> {
    const { checks = [] } = this.#rules

    return new Field(this.#build, { ...this.#rules, checks: [...checks, type] })
  }

  /**
   * Sets the value of a new record that leaves this field out. The field is
   * then never null. A function runs once for each record.
   */
  default(value: Data<B> | (() => Data<B>)): Field<NotNull<HasDefault<B>>> {
    if (value instanceof Date && Number.isNaN(value.getTime())) {
      throw new TypeError('A default must be a valid date.')
    }

    return new Field(
      (column) => {
        const builder = this.#build(column).notNull()

        if (typeof value === 'function') {
          return builder.$defaultFn(value as () => unknown)
        }

        // Drizzle Kit would write a date into the migration as text.
        return builder.default(
          value instanceof Date ? sql.raw(String(value.getTime())) : value,
        )
      },
      { ...this.#rules, initial: value },
    )
  }

  /** Leaves this field out when a record becomes JSON. */
  hidden(): Field<B> {
    return new Field(this.#build, { ...this.#rules, hidden: true })
  }

  get isHidden(): boolean {
    return this.#rules.hidden === true
  }

  /** Returns the value of a new record that leaves this field out. */
  initialValue(): unknown {
    const { initial = null } = this.#rules

    // A copy, because a record can change its date.
    return typeof initial === 'function' ? initial() : structuredClone(initial)
  }

  /** Builds the Drizzle column with the given name in the database. */
  toColumn(column: string): AnyBuilder {
    return this.#build(column)
  }

  /** The Zod type of a value that is not null. */
  toZod(): ZodType {
    const { type, limited = type, checks = [] } = this.#rules

    if (checks.length === 0) return limited

    // The limits hold for what is saved, such as a text without its spaces.
    return [...checks, limited].reduce((piped, next) => piped.pipe(next), type)
  }

  #withLimit(
    add: (type: ZodNumber | ZodString) => ZodNumber | ZodString,
  ): Field<B> {
    const { type, limited = type } = this.#rules

    return new Field(this.#build, {
      ...this.#rules,
      limited: add(limited as ZodNumber | ZodString),
    })
  }

  #withColumn<C extends SQLiteColumnBuilderBase>(
    change: (builder: AnyBuilder) => AnyBuilder,
  ): Field<C> {
    return new Field((column) => change(this.#build(column)), this.#rules)
  }
}

// Only `any` accepts a field of every column type.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyField = Field<any>

export type FieldSet = Readonly<Record<string, AnyField>>
