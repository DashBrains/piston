import { exports } from 'cloudflare:workers'
import { type DurableObject, type ObjectClass } from '../durable-object.js'
import { isRetiredObjectError, registryFor } from '../registry/connection.js'
import { rejectTransactionSelfCall } from './current-object.js'
import { restoreObjectError } from './errors.js'
import { addInsideRequest } from './inside.js'
import { type ReservedMethod, isHandler, objectMethods } from './names.js'
import { type ObjectResult } from './result.js'

const sharedName = '~piston:shared'

export type ObjectMethods<T extends DurableObject<unknown>> = {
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

export type ObjectStub<T extends DurableObject<unknown>> = ObjectMethods<T> & {
  /** Only a type. It lets `r.inside` refuse the client of another class. */
  readonly '~object': (instance: T) => T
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

  async function call<Result>(
    send: (stub: DurableObjectStub) => Promise<Result>,
  ): Promise<Result> {
    const current = (stub ??= durableObjectStub(object, name))
    rejectTransactionSelfCall(current)

    try {
      return await send(current)
    } catch (error) {
      // Cloudflare can invalidate a stub when a call fails.
      if (stub === current) stub = undefined

      throw callerError(object, name ?? sharedName, error)
    }
  }

  for (const method of objectMethods(object.prototype, base)) {
    if (isHandler(method)) continue

    // Keep the call on the native stub so Cloudflare sees the method name.
    methods[method] = (...args) =>
      call((current) =>
        Reflect.apply(Reflect.get(current, method), current, args),
      )
  }

  addInsideRequest(methods, object, name ?? sharedName, call)

  // The class supplies the callable keys and signatures. RPC carries the result.
  return methods as unknown as ObjectStub<T>
}

/** Turns what Cloudflare rejects a call with into the application's error. */
export function callerError(
  object: ObjectClass,
  name: string,
  error: unknown,
): unknown {
  return object.lookup !== undefined && isRetiredObjectError(error)
    ? registryFor(object).notFound(name)
    : restoreObjectError(error)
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

  return objectStubForName(object, name ?? sharedName)
}

/** Resolves a stub for any internal object name, including the shared name. */
export function objectStubForName(
  object: ObjectClass,
  objectName: string,
): DurableObjectStub {
  const namespace = Reflect.get(exports, object.name) as
    DurableObjectNamespace | undefined

  if (typeof namespace?.getByName !== 'function') {
    throw new Error(
      `No Durable Object namespace named ${object.name} is available. Put the class in app/objects/ and configure its SQLite export in cloudflare.config.ts.`,
    )
  }

  return object.location === undefined
    ? namespace.getByName(objectName)
    : namespace.getByName(objectName, { locationHint: object.location })
}
