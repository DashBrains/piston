import { type NotNull } from 'drizzle-orm'
import {
  type SQLiteColumnBuilderBase,
  type SQLiteIntegerBuilderInitial,
  integer,
} from 'drizzle-orm/sqlite-core'
import { int } from 'zod'
import { Field, requiredMessage } from '../fields/index.js'
import { type Source } from '../records/index.js'

type Key = SQLiteIntegerBuilderInitial<''>

/** The parent of a record, as `fields()` receives it. */
export class BelongsTo<Parent, B extends SQLiteColumnBuilderBase> {
  /** Carries the type of the parent. It has no value. */
  declare readonly _: Parent

  constructor(
    readonly model: () => Source,
    /** The field that holds the parent's ID. */
    readonly key: Field<B, false>,
  ) {}

  /** Rejects a record without a parent. */
  required(): BelongsTo<Parent, NotNull<B>> {
    return new BelongsTo(this.model, this.key.required())
  }

  /** Rejects a second record with the same parent. */
  unique(): BelongsTo<Parent, B> {
    return new BelongsTo(this.model, this.key.unique())
  }
}

/**
 * Gives a record a parent. `post: belongsTo(() => Post)` adds the field
 * `postId`, with a foreign key to the table of `Post`, and `await comment.post`.
 *
 * TypeScript cannot infer the class when foreign keys form a circle, such as a
 * comment that replies to a comment. Name it, as in
 * `parent: belongsTo<Comment>(() => Comment)`. TypeScript then cannot check that
 * the name and the class are the same model.
 */
export function belongsTo<
  // `any` accepts the constructor of every model.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Class extends abstract new (...args: any) => object,
  // Makes `belongsTo<Comment>` choose the signature below.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _Inferred,
>(model: () => Class): BelongsTo<InstanceType<Class>, Key>
// `any` stops TypeScript from reading the class, which would close the circle.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function belongsTo<Parent>(model: () => any): BelongsTo<Parent, Key>

export function belongsTo(model: () => Source): BelongsTo<object, Key> {
  // The arrow function runs after every class has loaded.
  const key = new Field<Key, false>(
    (column) => integer(column).references(() => model().table.id),
    { type: int(requiredMessage) },
  )

  return new BelongsTo(model, key)
}
