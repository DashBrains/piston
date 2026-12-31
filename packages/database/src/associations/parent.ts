import { eq } from 'drizzle-orm'
import {
  RecordNotFound,
  type Source,
  findRecords,
  foreignKeyOf,
} from '../records/index.js'
import { type Parents } from './definitions.js'
import { Unloaded } from './unloaded.js'

type AnyRecord = Readonly<Record<string, unknown>>

/** What a record returns for a parent that no query included. */
class Parent extends Unloaded<object | null> {
  readonly #model: () => Source
  readonly #id: unknown

  constructor(model: () => Source, id: unknown) {
    super()
    this.#model = model
    this.#id = id
  }

  protected async load(): Promise<object | null> {
    if (typeof this.#id !== 'number') return null

    const model = this.#model()

    const [record] = await findRecords(model, {
      conditions: [eq(model.table.id, this.#id)],
    })

    if (record === undefined) throw new RecordNotFound(model.name, this.#id)

    return record
  }
}

/** Adds a getter for each parent to the class that `fields()` returns. */
export function defineParents(prototype: object, parents: Parents): void {
  for (const [name, { model }] of Object.entries(parents)) {
    Object.defineProperty(prototype, name, {
      configurable: true,
      get(this: AnyRecord) {
        return new Parent(model, this[foreignKeyOf(name)])
      },
    })
  }
}

/** Keeps a loaded parent on a record until its foreign key changes. */
export function setParent(
  record: object,
  name: string,
  parent: { readonly id: number } | null,
  model: () => Source,
): void {
  const foreignKey = foreignKeyOf(name)

  Object.defineProperty(record, name, {
    configurable: true,
    get(this: AnyRecord) {
      const id = this[foreignKey] ?? null

      if (id === null) return null

      return id === parent?.id ? parent : new Parent(model, id)
    },
  })
}
