import { type SQL, sql } from 'drizzle-orm'
import { type Source, columnOf } from '../records/index.js'
import { findChildrenOf } from './children-of.js'
import { type Children } from './has-many.js'

/** Deletes the records of one model whose ID is in one of the lists. */
export interface Step {
  readonly source: Source
  readonly ids: readonly SQL[]
}

/** The records of one model below one parent, as a query for their IDs. */
interface Selection {
  readonly source: Source
  readonly ids: SQL
}

/** Plans the deletes of a record and its children, with the record last. */
export async function planDeletes(source: Source, id: number): Promise<Step[]> {
  return sortSteps(await selectBelow({ source, ids: sql`select ${id}` }))
}

/** Lists the selected records after everything that goes with them. */
async function selectBelow(
  { source, ids }: Selection,
  parents: readonly Source[] = [],
): Promise<Selection[]> {
  if (parents.includes(source)) {
    const circle = [...parents, source].map(({ name }) => name).join(', ')

    throw new Error(
      `onDelete: 'delete' forms a circle: ${circle}. Remove it from one of their hasMany().`,
    )
  }

  const children = await findChildrenOf(source)

  const deleted = [...children.values()]
    .filter(({ areDeleted }) => areDeleted)
    .map((found) => ({ child: found.model, key: keyColumn(source, found) }))

  const own = deleted.filter(({ child }) => child === source)
  const ownKeys = own.map(({ key }) => key)
  const all = own.length > 0 ? withOwnChildren(source, ids, ownKeys) : ids
  const below: Selection[] = []

  for (const { child, key } of deleted) {
    if (child === source) continue

    const childIds = sql`select id from ${child.table} where ${key} in (${all})`

    below.push(
      ...(await selectBelow({ source: child, ids: childIds }, [
        ...parents,
        source,
      ])),
    )
  }

  return [...below, { source, ids: all }]
}

/**
 * Makes one step for each model, after the steps of all models that belong to
 * it. Two models that belong to each other keep the order they came in.
 */
function sortSteps(selections: readonly Selection[]): Step[] {
  const waiting = Map.groupBy(selections, ({ source }) => source)
  const steps: Step[] = []

  for (;;) {
    const entries = [...waiting]

    const free = entries.find(([parent]) =>
      entries.every(([child]) => child === parent || !belongsTo(child, parent)),
    )

    const next = free ?? entries[0]

    if (next === undefined) return steps

    const [source, selected] = next
    steps.push({ source, ids: selected.map(({ ids }) => ids) })
    waiting.delete(source)
  }
}

function belongsTo(child: Source, parent: Source): boolean {
  return Object.values(child.definedParents ?? {}).some(
    ({ model }) => model() === parent,
  )
}

/** Adds every level below, for a model such as a comment with replies. */
function withOwnChildren(source: Source, ids: SQL, keys: readonly SQL[]): SQL {
  const isBelow = sql.join(
    keys.map((key) => sql`child.${key} = tree.id`),
    sql` or `,
  )

  return sql`with recursive tree(id) as (${ids} union select child.id from ${source.table} as child join tree on ${isBelow}) select id from tree`
}

/** The column without its table, which has another name in some queries. */
function keyColumn(parent: Source, children: Children): SQL {
  const { name } = columnOf(children.model, children.foreignKeyTo(parent))

  return sql`${sql.identifier(name)}`
}
