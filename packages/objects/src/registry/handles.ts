import { type DurableObject, type ObjectClass } from '../durable-object.js'
import { objectClient } from '../rpc/client.js'
import { type ObjectRegistry, type RegistryEntry } from './connection.js'
import {
  type AddressedObject,
  type LookupValues,
  type RegisteredObjectHandle,
} from './types.js'

export function addressedObject<T extends DurableObject<unknown>>(
  object: ObjectClass<T>,
  base: object,
  id: string,
): AddressedObject<T> {
  if (typeof id !== 'string' || id === '') {
    throw new TypeError(`${object.name}.get() needs a non-empty ID.`)
  }

  return Object.assign(objectClient(object, base, id), { id })
}

export function registeredHandle<
  T extends DurableObject<unknown>,
  Keys extends readonly string[],
>(
  object: ObjectClass<T>,
  base: object,
  registry: ObjectRegistry,
  { id, lookup }: RegistryEntry,
): RegisteredObjectHandle<T, Keys> {
  return Object.assign(addressedObject(object, base, id), {
    // The registry checked these values against the class's lookup keys.
    lookup: lookup as LookupValues<Keys>,
    async rename(input: unknown) {
      const entry = await registry.rename(id, input)

      return registeredHandle<T, Keys>(object, base, registry, entry)
    },
    destroy: () => registry.destroy(id),
  })
}

export async function* registeredHandles<
  T extends DurableObject<unknown>,
  Keys extends readonly string[],
>(
  object: ObjectClass<T>,
  base: object,
  registry: ObjectRegistry,
): AsyncIterable<RegisteredObjectHandle<T, Keys>> {
  for await (const entry of registry.all()) {
    yield registeredHandle<T, Keys>(object, base, registry, entry)
  }
}
