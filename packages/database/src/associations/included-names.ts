import { type Source } from '../records/index.js'
import { childrenOf } from './children-of.js'
import { Unloaded } from './unloaded.js'

/** Names the associations that a query has included on this record. */
export function includedNames(source: Source, record: object): string[] {
  // A class has a getter for each parent, and `include()` adds one to a record.
  const parents = Object.keys(source.definedParents ?? {}).filter((name) =>
    Object.hasOwn(record, name),
  )

  const children = [...childrenOf(source, record).keys()].filter((name) =>
    isLoaded(record, name),
  )

  return [...parents, ...children]
}

/** Leaves out an included parent whose foreign key has changed. */
export function loadedNames(source: Source, record: object): string[] {
  return includedNames(source, record).filter((name) => isLoaded(record, name))
}

function isLoaded(record: object, name: string): boolean {
  return !(Reflect.get(record, name) instanceof Unloaded)
}
