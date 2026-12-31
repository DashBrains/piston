import { type AnyField, type FieldSet } from '../fields/index.js'
import { foreignKeyOf } from '../records/index.js'
import { type BelongsTo } from './belongs-to.js'
import { type Unloaded } from './unloaded.js'

// Only `any` accepts every parent, required or not.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyBelongsTo = BelongsTo<any, any>

/** The parents of a model by name, such as `post`. */
export type Parents = Readonly<Record<string, AnyBelongsTo>>

/** What `fields()` accepts. */
export type Definitions = Readonly<Record<string, AnyBelongsTo | AnyField>>

/** The fields with a column. `post: belongsTo(…)` becomes `postId`. */
export type FieldsOf<D extends Definitions> = {
  [
    K in keyof D as D[K] extends AnyBelongsTo ? `${K & string}Id` : K
  ]: D[K] extends AnyBelongsTo ? D[K]['key'] : Extract<D[K], AnyField>
}

/** The parents as a record holds them, to await or loaded by `include()`. */
export type ParentsOf<D extends Definitions> = {
  readonly [
    K in keyof D as D[K] extends AnyBelongsTo ? K : never
  ]: D[K] extends BelongsTo<infer Parent, infer B>
    ? Loadable<B['_'] extends { notNull: true } ? Parent : Parent | null>
    : never
}

type Loadable<T> = T | Unloaded<T>

/** Separates the parents from the fields and gives each its foreign key. */
export function readDefinitions(definitions: Definitions): {
  fields: FieldSet
  parents: Parents
} {
  const fields: [string, AnyField][] = []
  const parents: [string, AnyBelongsTo][] = []

  for (const [name, definition] of Object.entries(definitions)) {
    if (!('key' in definition)) {
      fields.push([name, definition])
      continue
    }

    const foreignKey = foreignKeyOf(name)

    if (Object.hasOwn(definitions, foreignKey)) {
      throw new Error(
        `A model cannot define both ${name} and ${foreignKey}, because belongsTo() adds ${foreignKey}. Remove that field.`,
      )
    }

    fields.push([foreignKey, definition.key])
    parents.push([name, definition])
  }

  return {
    fields: Object.fromEntries(fields),
    parents: Object.fromEntries(parents),
  }
}
