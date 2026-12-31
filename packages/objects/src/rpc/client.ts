import { exports } from 'cloudflare:workers'
import { type DurableObject, type ObjectClass } from '../durable-object.js'
import { isRetiredObjectError, registryFor } from '../registry/connection.js'
import { restoreObjectError } from './errors.js'
import { type ReservedMethod, isHandler, objectMethods } from './names.js'
import { type ObjectResult } from './result.js'

const sharedName = '~piston:shared'

export type ObjectStub<T extends DurableObject<unknown>> = {
  [
    K in keyof T as K extends string
      ? K extends keyof DurableObject<unknown> | ReservedMethod
        ? never
        : T[K] extends (...args: never[]) => unknown
          ? K
          : never
      : never
  ]: T[K] extends (...args: infer Args) => infer Result
    ? (...args: Args) => Promise<ObjectResult<Awaited<Result>>>
    : never
}

export function objectClient<T extends DurableObject<unknown>>(
  object: ObjectClass<T>,
  base: object,
  name?: string,
): ObjectStub<T> {
  let stub: DurableObjectStub | undefined = durableObjectStub(object, name)

  const methods = Object.create(null) as Record<
    string,
    (...args: unknown[]) => Promise<unknown>
  >

  for (const method of objectMethods(object.prototype, base)) {
    if (isHandler(method)) continue

    methods[method] = async (...args) => {
      const current = (stub ??= durableObjectStub(object, name))

      try {
        // Keep the call on the native stub so Cloudflare sees the method name.
        return await Reflect.apply(Reflect.get(current, method), current, args)
      } catch (error) {
        // Cloudflare can invalidate a stub when a call fails.
        if (stub === current) stub = undefined

        if (
          name !== undefined &&
          object.lookup !== undefined &&
          isRetiredObjectError(error)
        ) {
          throw registryFor(object).notFound(name)
        }

        throw restoreObjectError(error)
      }
    }
  }

  // The class supplies the callable keys and signatures. RPC carries the result.
  return methods as ObjectStub<T>
}

/** Returns Cloudflare's native stub for the same instance as get() or named(). */
export function durableObjectStub(
  object: ObjectClass,
  name?: string,
): DurableObjectStub {
  if (name === '') {
    throw new TypeError(`${object.name}.named() needs a non-empty name.`)
  }

  if (name === sharedName) {
    throw new TypeError(
      `${object.name}.named() cannot use the reserved name "${sharedName}". Call ${object.name}.get() for the shared object.`,
    )
  }

  const namespace = Reflect.get(exports, object.name) as
    DurableObjectNamespace | undefined

  if (typeof namespace?.getByName !== 'function') {
    throw new Error(
      `No Durable Object namespace named ${object.name} is available. Put the class in app/objects/ and configure its SQLite export in cloudflare.config.ts.`,
    )
  }

  return object.location === undefined
    ? namespace.getByName(name ?? sharedName)
    : namespace.getByName(name ?? sharedName, { locationHint: object.location })
}
