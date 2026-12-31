import { type Source } from '../records/index.js'
import { childrenOf } from './children-of.js'
import { Unloaded } from './unloaded.js'

/** Names the associations that a query has loaded on this record. */
export function loadedNames(source: Source, record: object): string[] {
  const parents = Object.keys(source.definedParents ?? {})

  return [...parents, ...childrenOf(source, record).keys()].filter(
    (name) => !(Reflect.get(record, name) instanceof Unloaded),
  )
}
