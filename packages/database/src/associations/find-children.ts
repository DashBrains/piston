import { asc } from 'drizzle-orm'
import { type Source, columnOf, findRecords, inList } from '../records/index.js'
import { type Children } from './has-many.js'

/** Reads the children of these parents, in the order of their IDs. */
export async function findChildren(
  parent: Source,
  children: Children,
  parentIds: readonly number[],
): Promise<object[]> {
  const child = children.model
  const foreignKey = columnOf(child, children.foreignKeyTo(parent))

  return findRecords(child, {
    conditions: [inList(foreignKey, parentIds)],
    orders: [asc(child.table.id)],
  })
}
