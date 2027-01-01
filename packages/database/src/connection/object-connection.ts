import { type DrizzleSqliteDODatabase } from 'drizzle-orm/durable-sqlite'
import { type FieldSet } from '../fields/index.js'

export interface ModelName {
  readonly name: string
  readonly definedFields?: FieldSet
}

export interface ObjectWithModels {
  readonly name: string
  readonly models?: readonly ModelName[] | undefined
}

export interface ObjectConnection {
  readonly owner: ObjectWithModels
  readonly id: DurableObjectId
  readonly database: DrizzleSqliteDODatabase
  readonly storage: DurableObjectStorage
}

const owners = new WeakMap<ModelName, Set<ObjectWithModels>>()
let currentConnection: (() => ObjectConnection | undefined) | undefined

/** Marks a class's models as stored in Durable Objects when the Worker loads. */
export function registerObjectModels(
  owner: ObjectWithModels,
  getConnection: () => ObjectConnection | undefined,
): void {
  currentConnection = getConnection

  for (const model of owner.models ?? []) {
    const storedIn = owners.get(model) ?? new Set<ObjectWithModels>()
    storedIn.add(owner)
    owners.set(model, storedIn)
  }
}

export function storedInObject(model: ModelName): boolean {
  return owners.has(model)
}

export function objectConnection(
  model: ModelName,
): ObjectConnection | undefined {
  const storedIn = owners.get(model)

  if (storedIn === undefined) return undefined

  const connection = currentConnection?.()

  if (connection !== undefined && storedIn.has(connection.owner)) {
    return connection
  }

  // A development server loads a changed class again beside the old one.
  const names = [...new Set([...storedIn].map(({ name }) => name))].sort()
  const classes = new Intl.ListFormat('en').format(names)

  const method =
    names.length === 1
      ? `a method of ${classes}`
      : 'a method on one of those objects'

  throw new Error(
    `${model.name} is stored in ${classes} objects. Use it in ${method}.`,
  )
}
