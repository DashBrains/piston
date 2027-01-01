import { type DurableObject, type ObjectClass } from '../durable-object.js'
import { runAllTimers } from '../timers/index.js'

export const applicationObject = Symbol('applicationObject')
export const objectScope = Symbol('objectScope')
export const objectState = Symbol('objectState')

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
