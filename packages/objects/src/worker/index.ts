import { DurableObject as CloudflareObject } from 'cloudflare:workers'
import { DurableObject, type ObjectClass } from '../durable-object.js'
import { type ObjectStub } from '../rpc/client.js'
import { outgoingObjectError } from '../rpc/errors.js'
import { isHandler, objectMethods } from '../rpc/names.js'
import { objectResult } from '../rpc/result.js'

export { durableObjectStub } from '../rpc/client.js'
export { registerObjectErrors } from '../rpc/errors.js'

const applicationObject = Symbol('applicationObject')

/** Gives Cloudflare an entrypoint for the RPC methods on one application class. */
export function exportDurableObject<Env, T extends DurableObject<Env>>(
  ObjectClass: new (ctx: DurableObjectState, env: Env) => T,
): new (
  ctx: DurableObjectState,
  env: Env,
) => CloudflareObject<Env> & ObjectStub<T> {
  class ObjectExport extends CloudflareObject<Env> {
    readonly [applicationObject]: T

    constructor(ctx: DurableObjectState, env: Env) {
      super(ctx, env)

      try {
        this[applicationObject] = new ObjectClass(ctx, env)
      } catch (error) {
        throw outgoingObjectError(error)
      }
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
          const instance = this[applicationObject]
          const method: unknown = Reflect.get(instance, name)

          if (typeof method !== 'function') {
            throw new TypeError(
              `${ObjectClass.name}.${name} is no longer a method.`,
            )
          }

          const result: unknown = await Reflect.apply(method, instance, args)

          return handler ? result : objectResult(result)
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
  const inner: unknown = Reflect.get(entrypoint, applicationObject)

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
