import { type SQLiteTable, getTableConfig } from 'drizzle-orm/sqlite-core'
import { Model } from '../models/index.js'
import { foreignKeyOf } from '../records/index.js'

export interface Schemas {
  readonly database: Record<string, SQLiteTable>
  readonly objects: Record<string, Record<string, SQLiteTable>>
}

/**
 * Splits model tables between D1 and each exported Durable Object class that
 * lists `static models`, and refuses `belongsTo` references across them.
 */
export function schemasOf(
  classes: Readonly<Record<string, unknown>>,
  objectNames: Iterable<string> = [],
): Schemas {
  const objectModels = new Map<string, Set<typeof Model>>()
  const ownersOfModel = new Map<typeof Model, string[]>()

  for (const objectName of [...new Set(objectNames)].sort()) {
    if (!Object.hasOwn(classes, objectName)) continue

    const models = modelsOfObject(objectName, classes[objectName])

    if (models.size === 0) continue

    objectModels.set(objectName, models)

    for (const model of models) {
      const owners = ownersOfModel.get(model)

      if (owners === undefined) ownersOfModel.set(model, [objectName])
      else owners.push(objectName)
    }
  }

  const databaseModels = new Set<typeof Model>()

  for (const value of Object.values(classes)) {
    if (!isModelWithFields(value) || ownersOfModel.has(value)) continue

    databaseModels.add(value)
  }

  checkDatabaseReferences(databaseModels, ownersOfModel)

  for (const [objectName, models] of objectModels) {
    checkObjectReferences(objectName, models, ownersOfModel)
  }

  const database = collectTables(databaseModels)

  const objects = Object.fromEntries(
    [...objectModels].map(([objectName, models]) => [
      objectName,
      collectTables(models, objectName),
    ]),
  )

  return { database, objects }
}

function modelsOfObject(objectName: string, value: unknown): Set<typeof Model> {
  if (typeof value !== 'function') return new Set()

  const declared: unknown = Reflect.get(value, 'models')

  if (declared === undefined) return new Set()

  if (!Array.isArray(declared)) {
    throw new Error(`${objectName}.models must be an array of model classes.`)
  }

  const models = new Set<typeof Model>()

  for (const entry of declared) {
    if (isModelWithFields(entry)) {
      models.add(entry)
      continue
    }

    if (typeof entry === 'function' && entry.prototype instanceof Model) {
      throw new Error(
        `${objectName}.models: ${entry.name} has no fields. List only models defined with fields().`,
      )
    }

    const label =
      typeof entry === 'function' && entry.name !== ''
        ? entry.name
        : String(entry)

    throw new Error(`${objectName}.models: ${label} is not a model class.`)
  }

  return models
}

function checkDatabaseReferences(
  models: ReadonlySet<typeof Model>,
  ownersOfModel: ReadonlyMap<typeof Model, readonly string[]>,
): void {
  for (const model of models) {
    for (const belongsTo of Object.values(model.definedParents ?? {})) {
      const parent = belongsTo.model() as typeof Model
      const owners = ownersOfModel.get(parent)

      if (owners === undefined) continue

      throw new Error(
        `${model.name} is stored in D1 and cannot belong to ${parent.name}, which is stored in ${formatList(owners)}. Remove the reference or add ${model.name} to static models.`,
      )
    }
  }
}

function checkObjectReferences(
  objectName: string,
  models: ReadonlySet<typeof Model>,
  ownersOfModel: ReadonlyMap<typeof Model, readonly string[]>,
): void {
  for (const model of models) {
    for (const belongsTo of Object.values(model.definedParents ?? {})) {
      const parent = belongsTo.model() as typeof Model

      if (models.has(parent)) continue

      const owners = ownersOfModel.get(parent)

      if (owners === undefined) {
        throw new Error(
          `${model.name} is stored in ${objectName} and cannot belong to ${parent.name} in D1. Add ${parent.name} to ${objectName}.models or store the ID in an integer() field.`,
        )
      }

      throw new Error(
        `${model.name} is stored in ${objectName} and cannot belong to ${parent.name}, which is not in ${objectName}.models. Add ${parent.name} to ${objectName}.models or remove the reference.`,
      )
    }
  }
}

function collectTables(
  models: ReadonlySet<typeof Model>,
  objectName?: string,
): Record<string, SQLiteTable> {
  const tables = new Map<string, SQLiteTable>()
  const owners = new Map<string, string>()

  for (const model of models) {
    const { table } = model
    const { name } = getTableConfig(table)
    const owner = owners.get(name)

    if (owner !== undefined) {
      const scope = objectName === undefined ? '' : ` in ${objectName}`

      throw new Error(
        `${owner} and ${model.name} both use the table ${name}${scope}. Set "static tableName" on one of them.`,
      )
    }

    owners.set(name, model.name)
    tables.set(name, table)
  }

  return Object.fromEntries(tables)
}

export function isModelWithFields(value: unknown): value is typeof Model {
  return (
    typeof value === 'function' &&
    value.prototype instanceof Model &&
    (value as typeof Model).definedFields !== undefined
  )
}

/** Returns the JavaScript fields that hold IDs for this parent model. */
export function foreignKeysTo(
  model: typeof Model,
  parent: typeof Model,
): string[] {
  return Object.entries(model.definedParents ?? {})
    .filter(([, association]) => association.model() === parent)
    .map(([name]) => foreignKeyOf(name))
}

function formatList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  if (names.length === 2) return `${names[0]} and ${names[1]}`

  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}
