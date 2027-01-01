import { DurableObject as CloudflareObject } from 'cloudflare:workers'
import { DurableObject, type ObjectClass } from '../durable-object.js'
import {
  addRegistryMethods,
  canOpenObject,
  requireObjectMarker,
} from '../registry/object-storage.js'
import { type ObjectMethods } from '../rpc/client.js'
import { runInCurrentObject } from '../rpc/current-object.js'
import { outgoingObjectError } from '../rpc/errors.js'
import { isHandler, objectMethods } from '../rpc/names.js'
import { objectResult } from '../rpc/result.js'
import { addTimerAlarm, hasDueTimer, runAllTimers } from '../timers/index.js'
import { type InsideHandlers, addInsideMethods } from './inside.js'

export { durableObjectStub } from '../rpc/client.js'
export { registerObjectErrors } from '../rpc/errors.js'
export { type InsideHandlers, jobObjects } from './inside.js'

const applicationObject = Symbol('applicationObject')
const objectScope = Symbol('objectScope')
const objectState = Symbol('objectState')
const postponeAlarm = Symbol('postponeAlarm')

interface ObjectTables {
  open(storage: DurableObjectStorage): void
  run<T>(storage: DurableObjectStorage, callback: () => T): T
}

export interface ExportOptions extends InsideHandlers {
  readonly tables?: ObjectTables | undefined
}

type Application<T> = { readonly instance: T } | { readonly error: unknown }

/** Gives Cloudflare an entrypoint for the RPC methods on one application class. */
export function exportDurableObject<Env, T extends DurableObject<Env>>(
  ObjectClass: ObjectClass<T> & (new (ctx: DurableObjectState, env: Env) => T),
  { tables, ...handlers }: ExportOptions = {},
): new (
  ctx: DurableObjectState,
  env: Env,
) => CloudflareObject<Env> & ObjectMethods<T> {
  if (tables === undefined && ObjectClass.models?.length) {
    throw new Error(
      `${ObjectClass.name} declares static models. Add @pistonjs/database and use piston() or pistonTest() to load its tables.`,
    )
  }

  const registered = ObjectClass.lookup !== undefined

  class ObjectExport extends CloudflareObject<Env> {
    #application: Application<T> | undefined
    #constructorFailure: { readonly error: unknown } | undefined

    constructor(ctx: DurableObjectState, env: Env) {
      super(ctx, env)

      if (registered) return

      try {
        this.#open()
      } catch (error) {
        // A throw here fails the event, drops what the constructor wrote and
        // makes Cloudflare create the object again for the next event.
        if (!hasDueTimer(ctx.storage)) throw outgoingObjectError(error)

        // With a timer due, the event can be its alarm. Cloudflare drops an
        // alarm that keeps failing, so that event postpones it and then throws.
        this.#constructorFailure = { error }
      }
    }

    /** Fails the event and resets the object, as a throw in the constructor does. */
    #failConstructor(error: unknown): never {
      const outgoing = outgoingObjectError(error)

      this.ctx
        .blockConcurrencyWhile(() => Promise.reject(outgoing))
        .catch(() => {})

      throw outgoing
    }

    #open(): Application<T> {
      if (this.#application !== undefined) return this.#application

      try {
        tables?.open(this.ctx.storage)
      } catch (error) {
        // A thrown constructor rolls back earlier migrations in workerd.
        this.#application = { error }

        return this.#application
      }

      const instance = this[objectScope](
        () => new ObjectClass(this.ctx, this.env),
      )

      if (Object.hasOwn(instance, 'alarm')) {
        throw new TypeError(
          `${ObjectClass.name} declares alarm as a field, and Cloudflare calls only methods. Write it as a method, alarm() { … }.`,
        )
      }

      this.#application = { instance }

      return this.#application
    }

    [applicationObject](): T {
      if (registered) requireObjectMarker(ObjectClass, this.ctx)

      if (this.#constructorFailure !== undefined) {
        this.#failConstructor(this.#constructorFailure.error)
      }

      const application = this.#open()

      if ('error' in application) throw application.error

      return application.instance
    }

    /** Cloudflare deletes an alarm that keeps failing, so ask for a new one. */
    async [postponeAlarm](): Promise<boolean> {
      if (registered && !canOpenObject(this.ctx.storage)) return true

      if (this.#constructorFailure !== undefined) {
        await this.ctx.storage.setAlarm(Date.now() + 60_000)
        await this.ctx.storage.sync()
        this.#failConstructor(this.#constructorFailure.error)
      }

      try {
        this[applicationObject]()

        return false
      } catch (error) {
        // eslint-disable-next-line no-console -- No caller receives an alarm's error.
        console.error(error)
        await this.ctx.storage.setAlarm(Date.now() + 60_000)

        return true
      }
    }

    [objectScope]<Result>(callback: () => Result): Result {
      return runInCurrentObject({ id: this.ctx.id }, () =>
        tables === undefined
          ? callback()
          : tables.run(this.ctx.storage, callback),
      )
    }

    [objectState](): DurableObjectState {
      return this.ctx
    }

    static installTimerAlarm(): void {
      addTimerAlarm(this.prototype, {
        object: ObjectClass,
        state: (wrapper: ObjectExport) => wrapper.ctx,
        postpone: (wrapper: ObjectExport) => wrapper[postponeAlarm](),
        instance: (wrapper: ObjectExport) => wrapper[applicationObject](),
        runInScope: (wrapper, callback) => wrapper[objectScope](callback),
      })
    }

    static installRegistryMethods(): void {
      addRegistryMethods(this.prototype, {
        object: ObjectClass,
        state: (wrapper: ObjectExport) => wrapper.ctx,
        open: (wrapper: ObjectExport) => wrapper[applicationObject](),
      })
    }

    static installInsideMethods(): void {
      addInsideMethods(this.prototype, {
        object: ObjectClass,
        handlers,
        state: (wrapper: ObjectExport) => wrapper.ctx,
        env: (wrapper: ObjectExport) => wrapper.env,
        async run(wrapper, callback) {
          wrapper[applicationObject]()

          return wrapper[objectScope](callback)
        },
      })
    }
  }

  ObjectExport.installInsideMethods()

  if (registered) ObjectExport.installRegistryMethods()

  const methods = objectMethods(ObjectClass.prototype, DurableObject.prototype)

  if (!methods.includes('alarm')) ObjectExport.installTimerAlarm()

  for (const name of methods) {
    if (registered && ['lookup', 'rename', 'destroy'].includes(name)) {
      throw new TypeError(
        `${ObjectClass.name}.${name}() conflicts with a registered Durable Object handle. Rename the method.`,
      )
    }

    const handler = isHandler(name)

    Object.defineProperty(ObjectExport.prototype, name, {
      async value(this: ObjectExport, ...args: unknown[]): Promise<unknown> {
        try {
          if (name === 'alarm' && (await this[postponeAlarm]())) return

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
  ) => CloudflareObject<Env> & ObjectMethods<T>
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
export async function runWithObjectInstance<
  T extends DurableObject<unknown>,
  Result,
>(
  object: ObjectClass<T>,
  entrypoint: object,
  callback: (instance: T) => Result | PromiseLike<Result>,
): Promise<Result> {
  const instance = objectInstance(object, entrypoint)

  // Only Piston's wrapper has an application instance under that symbol.
  const wrapper = entrypoint as {
    [objectScope]<Value>(run: () => Value): Value
  }

  // A returned query runs when it is awaited, which must happen in the scope.
  return wrapper[objectScope](async () => await callback(instance))
}

/** Runs waiting Piston timers on an object without waiting for their delay. */
export async function runObjectTimers<T extends DurableObject<unknown>>(
  object: ObjectClass<T>,
  entrypoint: object,
): Promise<void> {
  const instance = objectInstance(object, entrypoint)

  // Only Piston's wrapper has these internal symbols.
  const wrapper = entrypoint as {
    [objectScope]<Value>(run: () => Value): Value
    [objectState](): DurableObjectState
  }

  await runAllTimers({
    className: object.name,
    instance,
    state: wrapper[objectState](),
    runInScope: (callback) => wrapper[objectScope](callback),
  })
}
