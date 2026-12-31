import { type Source, findRecords } from '../records/index.js'
import { Children } from './has-many.js'

type ChildrenByName = ReadonlyMap<string, Children>

const known = new WeakMap<Source, ChildrenByName>()

/** Finds every `hasMany()` of a model through one of its records. */
export function childrenOf(source: Source, record: object): ChildrenByName {
  const found = known.get(source)

  if (found) return found

  // They are class fields, so the class itself does not show them.
  const children = childrenOn(record)
  known.set(source, children)

  return children
}

/** Like `childrenOf()`, for a caller that may have to read a record first. */
export async function findChildrenOf(source: Source): Promise<ChildrenByName> {
  const found = known.get(source)

  if (found) return found

  const [record] = await findRecords(source, { limit: 1 })

  return record === undefined ? new Map() : childrenOf(source, record)
}

/** Tells the associations of a saved record whose children to load. */
export function attachChildren(
  source: Source,
  record: object,
  id: number,
): void {
  childrenOf(source, record)

  for (const children of childrenOn(record).values()) {
    children.attachTo(source, id)
  }
}

/** The children that no query has included. */
function childrenOn(record: object): ChildrenByName {
  return new Map(
    Object.entries(record).filter(
      (entry): entry is [string, Children] => entry[1] instanceof Children,
    ),
  )
}
