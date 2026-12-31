import {
  type Source,
  findRecords,
  foreignKeyOf,
  inList,
} from '../records/index.js'
import { childrenOf } from './children-of.js'
import { findChildren } from './find-children.js'
import { type Children } from './has-many.js'
import { setParent } from './parent.js'

type LoadedRecord = Record<string, unknown> & { readonly id: number }

/** Loads the named associations of all records, with one query for each. */
export async function loadAssociations(
  source: Source,
  records: readonly object[],
  names: readonly string[],
): Promise<void> {
  const loaded = records as readonly LoadedRecord[]
  const [first] = loaded

  if (first === undefined) return

  await Promise.all(
    names.map(async (name) => {
      const parent = source.definedParents?.[name]

      if (parent) return loadParents(loaded, name, parent.model)

      const children = childrenOf(source, first).get(name)

      if (children) return loadChildren(source, loaded, name, children)

      throw new Error(`${source.name} has no association named ${name}.`)
    }),
  )
}

async function loadParents(
  records: readonly LoadedRecord[],
  name: string,
  model: () => Source,
): Promise<void> {
  const foreignKey = foreignKeyOf(name)
  const keys = new Set(records.map((record) => record[foreignKey]))
  const ids = [...keys].filter((key) => typeof key === 'number')
  const parent = model()

  const parents =
    ids.length === 0
      ? []
      : ((await findRecords(parent, {
          conditions: [inList(parent.table.id, ids)],
        })) as LoadedRecord[])

  const byId = new Map<unknown, LoadedRecord>(
    parents.map((parent) => [parent.id, parent]),
  )

  for (const record of records) {
    setParent(record, name, byId.get(record[foreignKey]) ?? null, model)
  }
}

async function loadChildren(
  source: Source,
  records: readonly LoadedRecord[],
  name: string,
  association: Children,
): Promise<void> {
  const ids = records.map(({ id }) => id)
  const foreignKey = association.foreignKeyTo(source)

  const children = (await findChildren(
    source,
    association,
    ids,
  )) as LoadedRecord[]

  const byParent = Map.groupBy(children, (record) => record[foreignKey])

  for (const record of records) record[name] = byParent.get(record.id) ?? []
}
