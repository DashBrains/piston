import { asc } from 'drizzle-orm'
import { type Source, columnOf, findRecords, inList } from '../records/index.js'
import { foreignKeyTo } from './foreign-key-to.js'

/** Reads the children of these parents, in the order of their IDs. */
export async function findChildren(
  parent: Source,
  child: Source,
  parentIds: readonly number[],
): Promise<object[]> {
  const foreignKey = columnOf(child, foreignKeyTo(parent, child))

  return findRecords(child, {
    conditions: [inList(foreignKey, parentIds)],
    orders: [asc(child.table.id)],
  })
}
