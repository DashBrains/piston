import { type ObjectClass } from '../durable-object.js'
import { type Duration, parseDuration } from '../duration.js'
import { isHandler, isReservedMethod } from '../rpc/names.js'
import { runAllTimers, runDueTimers } from './runner.js'
import { ensureEarlierAlarm, storeTimer } from './storage.js'

// Cloudflare stores an alarm as 64-bit nanoseconds, which end in the year 2262.
const latestAlarm = 9_223_372_036_854

export { runAllTimers }
export type { TimerArgs, TimerDelay, TimerMethod } from './types.js'

export function hasCustomAlarm(instance: object, base: object): boolean {
  if (Object.prototype.hasOwnProperty.call(instance, 'alarm')) {
    return typeof Reflect.get(instance, 'alarm') === 'function'
  }

  let parent: object | null = Object.getPrototypeOf(instance)

  while (parent !== base && parent !== null) {
    if (Object.prototype.hasOwnProperty.call(parent, 'alarm')) {
      return typeof Reflect.get(parent, 'alarm') === 'function'
    }

    parent = Object.getPrototypeOf(parent)
  }

  return false
}

export async function scheduleTimer(
  instance: object,
  base: object,
  storage: DurableObjectStorage,
  delay: Duration,
  method: string,
  args: readonly unknown[],
): Promise<void> {
  const className = instance.constructor.name

  if (hasCustomAlarm(instance, base)) {
    throw new Error(
      `${className} defines its own alarm() and cannot use laterIn(), because Cloudflare gives each Durable Object one alarm. Replace alarm() with laterIn().`,
    )
  }

  if (typeof method !== 'string' || method === '') {
    throw new TypeError(
      `${className}.laterIn() needs the name of a method on ${className}.`,
    )
  }

  if (isHandler(method)) {
    throw new TypeError(
      `${className}.${method}() is a Cloudflare handler and cannot be scheduled with laterIn().`,
    )
  }

  if (isReservedMethod(method)) {
    throw new TypeError(
      `${className}.${method}() is reserved and cannot be scheduled with laterIn().`,
    )
  }

  if (typeof Reflect.get(instance, method) !== 'function') {
    throw new TypeError(
      `${className}.${method} is not a method on ${className}.`,
    )
  }

  const now = Date.now()

  // A timer without a delay still gets an alarm of its own.
  const milliseconds = Math.max(1, parseDuration(delay, now))
  const dueAt = now + milliseconds

  if (dueAt > latestAlarm) {
    throw new RangeError(
      `${className}.laterIn() cannot schedule ${method}() after the year 2262, which is the latest date a Cloudflare alarm accepts. Use a shorter delay.`,
    )
  }

  const key = storeTimer(storage.kv, className, {
    method,
    args,
    dueAt,
    attempt: 1,
  })

  try {
    await ensureEarlierAlarm(storage)
  } catch (error) {
    storage.kv.delete(key)
    throw error
  }
}

interface TimerAlarmExport<Wrapper> {
  readonly object: ObjectClass
  readonly state: (wrapper: Wrapper) => DurableObjectState
  readonly postpone: (wrapper: Wrapper) => Promise<boolean>
  readonly instance: (wrapper: Wrapper) => object
  readonly runInScope: <Result>(
    wrapper: Wrapper,
    callback: () => Promise<Result>,
  ) => Promise<Result>
}

/** Installs Piston's alarm handler when the class has no custom alarm(). */
export function addTimerAlarm<Wrapper extends object>(
  prototype: Wrapper,
  { object, state, postpone, instance, runInScope }: TimerAlarmExport<Wrapper>,
): void {
  Object.defineProperty(prototype, 'alarm', {
    async value(this: Wrapper): Promise<void> {
      if (await postpone(this)) return

      const application = instance(this)

      await runDueTimers({
        className: object.name,
        instance: application,
        state: state(this),
        runInScope: (callback) => runInScope(this, callback),
      })
    },
  })
}
