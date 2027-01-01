import { type $Type, type HasDefault, type NotNull, sql } from 'drizzle-orm'
import {
  type SQLiteColumnBuilder,
  type SQLiteColumnBuilderBase,
} from 'drizzle-orm/sqlite-core'
import { type ZodNumber, ZodString, type ZodType } from 'zod'
import { type FieldEffects } from './effects.js'
import { required } from './required.js'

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
  /** What `required()` says about a text that is empty or has only spaces. */
  readonly blank?: 'allowed' | 'refused'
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

interface RequiredOptions {
  /** Accepts an empty text, so that only null is refused. */
  readonly allowEmpty?: boolean | undefined
}

/** Only a text can be empty. */
type RequiredArguments<B extends SQLiteColumnBuilderBase> =
  Data<B> extends string ? [options?: RequiredOptions] : []

/** One field of a model. Each method returns a new field with one more rule. */
export class Field<
  B extends SQLiteColumnBuilderBase,
  Hidden extends boolean = boolean,
> {
  /** Exists only for TypeScript and is undefined when the code runs. */
  declare readonly _: B

  readonly #build: Build
  readonly #rules: Rules

  constructor(build: Build, rules: Rules) {
    this.#build = build
    this.#rules = rules
  }

  /**
   * Rejects null and a record that leaves this field out. A text must also have
   * more than spaces, unless `allowEmpty` is true.
   */
  required(...options: RequiredArguments<B>): Field<NotNull<B>, Hidden>
  required({ allowEmpty = false }: RequiredOptions = {}): Field<
    NotNull<B>,
    Hidden
  > {
    const isText = this.#rules.type instanceof ZodString

    return new Field((column) => this.#build(column).notNull(), {
      ...this.#rules,
      ...(isText && { blank: allowEmpty ? 'allowed' : 'refused' }),
    })
  }

  /** Rejects a value that another record already has. */
  unique(): Field<B, Hidden> {
    return this.#withColumn((builder) => builder.unique())
  }

  /** Sets the lowest number, or the lowest number of characters in a text. */
  min(limit: Limit<B>): Field<B, Hidden> {
    return this.#withLimit((type) => type.min(limit))
  }

  /** Sets the highest number, or the highest number of characters in a text. */
  max(limit: Limit<B>): Field<B, Hidden> {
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
  check<T extends Data<B>>(type: ZodType<T>): Field<$Type<B, T>, Hidden> {
    const { checks = [] } = this.#rules

    return new Field(this.#build, { ...this.#rules, checks: [...checks, type] })
  }

  /**
   * Sets the value of a new record that leaves this field out. The field is
   * then never null. A function runs once for each record.
   */
  default(
    value: Data<B> | (() => Data<B>),
  ): Field<NotNull<HasDefault<B>>, Hidden> {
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
  hidden(): Field<B, true> {
    return new Field(this.#build, { ...this.#rules, hidden: true })
  }

  get isHidden(): Hidden {
    return (this.#rules.hidden === true) as Hidden
  }

  /** Whether an empty text is a value, and not a field that was left out. */
  get isRequiredText(): boolean {
    return this.#rules.blank !== undefined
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
    const { type, limited = type, checks = [], blank } = this.#rules

    // The limits hold for what is saved, such as a text without its spaces.
    if (blank !== 'refused') {
      return checks.length === 0 ? limited : pipeAll([type, ...checks, limited])
    }

    const present = (type as ZodString).regex(/\S/, required)

    // Again after the checks, because one of them can empty the text.
    return pipeAll([present, ...checks, present, limited])
  }

  #withLimit(
    add: (type: ZodNumber | ZodString) => ZodNumber | ZodString,
  ): Field<B, Hidden> {
    const { type, limited = type } = this.#rules

    return new Field(this.#build, {
      ...this.#rules,
      limited: add(limited as ZodNumber | ZodString),
    })
  }

  #withColumn<C extends SQLiteColumnBuilderBase>(
    change: (builder: AnyBuilder) => AnyBuilder,
  ): Field<C, Hidden> {
    return new Field((column) => change(this.#build(column)), this.#rules)
  }
}

function pipeAll(steps: readonly ZodType[]): ZodType {
  return steps.reduce((piped, next) => piped.pipe(next))
}

/** The part of a field that models, queries and schema generation use. */
export interface AnyField {
  readonly _: SQLiteColumnBuilderBase
  readonly isHidden: boolean
  readonly isRequiredText: boolean
  readonly '~effects'?: FieldEffects
  initialValue(): unknown
  toColumn(column: string): AnyBuilder
  toZod(): ZodType
}

export type FieldSet = Readonly<Record<string, AnyField>>
