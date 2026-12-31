import { DurableObject as CloudflareObject } from 'cloudflare:workers'
import { DurableObject, type ObjectClass } from '../durable-object.js'
import { type ObjectStub } from '../rpc/client.js'
import { outgoingObjectError } from '../rpc/errors.js'
import { isHandler, objectMethods } from '../rpc/names.js'
import { objectResult } from '../rpc/result.js'

export { durableObjectStub } from '../rpc/client.js'
export { registerObjectErrors } from '../rpc/errors.js'

const applicationObject = Symbol('applicationObject')
const objectScope = Symbol('objectScope')

interface ObjectTables {
  open(storage: DurableObjectStorage): void
  run<T>(storage: DurableObjectStorage, callback: () => T): T
}

/** Gives Cloudflare an entrypoint for the RPC methods on one application class. */
export function exportDurableObject<Env, T extends DurableObject<Env>>(
  ObjectClass: ObjectClass<T> & (new (ctx: DurableObjectState, env: Env) => T),
  tables?: ObjectTables,
): new (
  ctx: DurableObjectState,
  env: Env,
) => CloudflareObject<Env> & ObjectStub<T> {
  if (tables === undefined && ObjectClass.models?.length) {
    throw new Error(
      `${ObjectClass.name} declares static models. Add @pistonjs/database and use piston() or pistonTest() to load its tables.`,
    )
  }

  class ObjectExport extends CloudflareObject<Env> {
    readonly #application:
      { readonly instance: T } | { readonly error: unknown }

    constructor(ctx: DurableObjectState, env: Env) {
      super(ctx, env)

      try {
        tables?.open(ctx.storage)
      } catch (error) {
        // A thrown constructor rolls back earlier migrations in workerd.
        this.#application = { error }

        return
      }

      try {
        const instance = this[objectScope](() => new ObjectClass(ctx, env))
        this.#application = { instance }
      } catch (error) {
        throw outgoingObjectError(error)
      }
    }

    [applicationObject](): T {
      const application = this.#application

      if ('error' in application) throw application.error

      return application.instance
    }

    [objectScope]<Result>(callback: () => Result): Result {
      return tables === undefined
        ? callback()
        : tables.run(this.ctx.storage, callback)
    }
  }

  for (const name of objectMethods(
    ObjectClass.prototype,
    DurableObject.prototype,
  )) {
    const handler = isHandler(name)

    Object.defineProperty(ObjectExport.prototype, name, {
      async value(this: ObjectExport, ...args: unknown[]): Promise<unknown> {
        try {
          const instance = this[applicationObject]()

          return await this[objectScope](async () => {
            const method: unknown = Reflect.get(instance, name)

            if (typeof method !== 'function') {
              throw new TypeError(
                `${ObjectClass.name}.${name} is no longer a method.`,
              )
            }

            const result: unknown = await Reflect.apply(method, instance, args)

            return handler ? result : objectResult(result)
          })
        } catch (error) {
          throw handler ? error : outgoingObjectError(error)
        }
      },
    })
  }

  // The prototype methods above forward to the application's own instance.
  return ObjectExport as new (
    ctx: DurableObjectState,
    env: Env,
  ) => CloudflareObject<Env> & ObjectStub<T>
}

/** Gives runInDurableObject callbacks the application's underlying instance. */
export function objectInstance<T extends DurableObject<unknown>>(
  object: ObjectClass<T>,
  entrypoint: object,
): T {
  const read: unknown = Reflect.get(entrypoint, applicationObject)

  const inner: unknown =
    typeof read === 'function' ? Reflect.apply(read, entrypoint, []) : undefined

  if (
    inner === null ||
    typeof inner !== 'object' ||
    !Object.prototype.isPrototypeOf.call(object.prototype, inner)
  ) {
    throw new TypeError(
      `This Durable Object was not exported from ${object.name}.`,
    )
  }

  return inner as T
}

/** Runs a test callback with the same storage context as an object method. */
export function runWithObjectInstance<T extends DurableObject<unknown>, Result>(
  object: ObjectClass<T>,
  entrypoint: object,
  callback: (instance: T) => Result,
): Result {
  const instance = objectInstance(object, entrypoint)

  // Only Piston's wrapper has an application instance under that symbol.
  const wrapper = entrypoint as {
    [objectScope]<Value>(run: () => Value): Value
  }

  return wrapper[objectScope](() => callback(instance))
}
