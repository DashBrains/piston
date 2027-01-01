import { exports } from 'cloudflare:workers'
import { type ObjectClass } from '../durable-object.js'

export interface RegistryEntry {
  readonly id: string
  readonly lookup: Readonly<Record<string, string>>
}

export interface ObjectRegistry {
  create(input: unknown): Promise<RegistryEntry>
  find(id: string): Promise<RegistryEntry>
  findBy(input: unknown): Promise<RegistryEntry>
  all(): AsyncIterable<RegistryEntry>
  rename(id: string, input: unknown): Promise<RegistryEntry>
  destroy(id: string): Promise<void>
  notFound(id: string): Error
}

const registries = new WeakMap<ObjectClass, ObjectRegistry>()

export const retiredObjectMessage = 'Piston retired the Durable Object.'

export function isRetiredObjectError(error: unknown): boolean {
  return (
    error instanceof Error &&
    'durableObjectReset' in error &&
    error.durableObjectReset === true &&
    error.message === retiredObjectMessage
  )
}

export function connectRegistry(
  object: ObjectClass,
  registry: ObjectRegistry,
): void {
  registries.set(object, registry)
}

export function registryFor(object: ObjectClass): ObjectRegistry {
  requireRegistered(object)
  const registry = registries.get(object)

  if (registry === undefined) {
    // A deployed seed has no objects, and reading one names that limit.
    Reflect.get(exports, object.name)

    throw new Error(
      `${object.name} uses static lookup. Add @pistonjs/database and load the object through piston() or pistonTest().`,
    )
  }

  return registry
}

function requireRegistered(object: ObjectClass): void {
  if (object.lookup !== undefined) return

  throw new TypeError(
    `${object.name} has no static lookup. Declare static lookup to register its objects, or call ${object.name}.get() or ${object.name}.named(name).`,
  )
}

export function requireUnregistered(object: ObjectClass): void {
  if (object.lookup === undefined) return

  throw new TypeError(
    `${object.name} uses static lookup. Call ${object.name}.create(), ${object.name}.find(id) or ${object.name}.get(id).`,
  )
}
