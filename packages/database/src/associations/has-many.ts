import { type Source } from '../records/index.js'
import { findChildren } from './find-children.js'
import { Unloaded } from './unloaded.js'

/** The children of a record: a list after `include()`, or one to await. */
export type HasMany<Child> = readonly Child[] | Unloaded<readonly Child[]>

interface HasManyOptions {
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
  options: HasManyOptions = {},
): HasMany<Child> {
  const children = new Children(
    model as unknown as () => Source,
    options.onDelete === 'delete',
  )

  return children as unknown as HasMany<Child>
}

/** What `hasMany()` puts on a record until a query includes the children. */
export class Children extends Unloaded<readonly object[]> {
  // Private fields keep `console.log()` of a record short.
  readonly #model: () => Source
  readonly #areDeleted: boolean
  #parent: { readonly source: Source; readonly id: number } | undefined

  constructor(model: () => Source, areDeleted: boolean) {
    super()
    this.#model = model
    this.#areDeleted = areDeleted
  }

  get model(): Source {
    return this.#model()
  }

  get areDeleted(): boolean {
    return this.#areDeleted
  }

  /** A class field cannot see its record, so the record passes itself. */
  attachTo(source: Source, id: number): void {
    this.#parent = { source, id }
  }

  protected async load(): Promise<readonly object[]> {
    // Nothing can belong to a record that was never saved.
    if (this.#parent === undefined) return []

    const { source, id } = this.#parent

    return findChildren(source, this.model, [id])
  }
}
