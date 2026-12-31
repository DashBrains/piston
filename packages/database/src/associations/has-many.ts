import { type Source } from '../records/index.js'
import { findChildren } from './find-children.js'
import { foreignKeyTo } from './foreign-key-to.js'
import { Unloaded } from './unloaded.js'

/** The children of a record: a list after `include()`, or one to await. */
export type HasMany<Child> = readonly Child[] | Unloaded<readonly Child[]>

/**
 * The names with a foreign key beside them, such as `post` with `postId`. It
 * reads no property types, which would form a circle in a model with replies.
 */
type ParentName<Names, All = Names> = Names extends `${infer Name}Id`
  ? Extract<All, Name>
  : never

interface HasManyOptions<Child> {
  /**
   * The child's name for this record. Only a child with two parents of one
   * class needs it, such as a message with a sender and a receiver.
   */
  readonly by?: ParentName<keyof Child>

  /**
   * Deletes the children with their parent, in one batch. SQL deletes them, so
   * the `destroy()` of a child does not run. Models that delete each other in a
   * circle are refused, once each of them has a record.
   */
  readonly onDelete?: 'delete'
}

/** Declares the records that belong to this one, as a field of the class. */
export function hasMany<Child extends object>(
  // `any` accepts the constructor of every model.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  model: () => abstract new (...args: any) => Child,
  options: HasManyOptions<Child> = {},
): HasMany<Child> {
  const children = new Children(
    model as unknown as () => Source,
    options.onDelete === 'delete',
    options.by,
  )

  return children as unknown as HasMany<Child>
}

/** What `hasMany()` puts on a record until a query includes the children. */
export class Children extends Unloaded<readonly object[]> {
  // Private fields keep `console.log()` of a record short.
  readonly #model: () => Source
  readonly #areDeleted: boolean
  readonly #by: string | undefined
  #parent: { readonly source: Source; readonly id: number } | undefined

  constructor(
    model: () => Source,
    areDeleted: boolean,
    by: string | undefined,
  ) {
    super()
    this.#model = model
    this.#areDeleted = areDeleted
    this.#by = by
  }

  get model(): Source {
    return this.#model()
  }

  get areDeleted(): boolean {
    return this.#areDeleted
  }

  /** The child's field that holds the ID of this parent. */
  foreignKeyTo(parent: Source): string {
    return foreignKeyTo(parent, this.model, this.#by)
  }

  /** A class field cannot see its record, so the record passes itself. */
  attachTo(source: Source, id: number): void {
    this.#parent = { source, id }
  }

  protected async load(): Promise<readonly object[]> {
    // Nothing can belong to a record that was never saved.
    if (this.#parent === undefined) return []

    const { source, id } = this.#parent

    return findChildren(source, this, [id])
  }
}
