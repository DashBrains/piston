import { isReservedMethod } from '../rpc/names.js'
import { firstTimer, nextTimerKey, syncAlarmToTimers } from './storage.js'
import { type StoredTimer } from './types.js'

// Matches retryDelay in packages/jobs/src/worker/delivery.ts.
const maxRetryDelaySeconds = 24 * 60 * 60
export const maxTimerRetries = 5
const maxRunTimersCount = 1000

// Cloudflare stops an alarm after 15 minutes. Timers that are still waiting
// after one minute move to a new alarm, so that a slow one costs them no time.
const maxAlarmRun = 60_000

const alarmRuns = new WeakMap<DurableObjectState, Promise<void>>()

export interface TimerExecution {
  readonly className: string
  readonly instance: object
  readonly state: DurableObjectState
  readonly runInScope: <Result>(
    callback: () => Promise<Result>,
  ) => Promise<Result>
}

export function retryDelaySeconds(
  attempt: number,
  random: () => number = Math.random,
): number {
  const seconds = attempt ** 4 + 2

  return Math.min(
    maxRetryDelaySeconds,
    Math.floor(seconds * (1 + 0.15 * random())),
  )
}

/** Runs the timers that are due, and remembers the run for runAllTimers(). */
export function runDueTimers(context: TimerExecution): Promise<void> {
  const run = runDue(context)
  alarmRuns.set(context.state, run)

  return run
}

async function runDue(context: TimerExecution): Promise<void> {
  const { className, instance, state, runInScope } = context
  const { storage } = state
  const { kv } = storage

  // A timer that comes due meanwhile gets its own alarm, with its own limits.
  const startedAt = Date.now()

  while (Date.now() - startedAt < maxAlarmRun) {
    const next = firstTimer(kv)

    if (next === undefined || next.timer.dueAt > startedAt) break

    const { key, timer } = next
    const retryDelay = retryDelaySeconds(timer.attempt)

    // Persist the next attempt before running so a reset such as ctx.abort()
    // counts this one and wakes the object again. The last attempt stores one
    // too. It does not run the method, and reports the reset.
    const nextKey = storage.transactionSync(() => {
      kv.delete(key)

      return storeNextAttempt(kv, timer, retryDelay)
    })

    await syncAlarmToTimers(storage)

    try {
      await runInScope(() => invokeTimer(instance, className, timer))
      kv.delete(nextKey)
    } catch (error) {
      // The method can have cleared the object's storage before it failed.
      const cleared = kv.get(nextKey) === undefined
      kv.delete(nextKey)

      if (missingRecord(error)) {
        logTimerFailure(state, className, timer, 'dropped', error)
      } else if (timer.attempt > maxTimerRetries) {
        logTimerFailure(
          state,
          className,
          timer,
          `failed after ${maxTimerRetries} retries`,
          asError(error),
        )
      } else if (cleared) {
        logTimerFailure(
          state,
          className,
          timer,
          'failed after its retry was cleared',
          asError(error),
        )
      } else {
        // The wait starts when the attempt fails, as it does for a job.
        storeNextAttempt(kv, timer, retryDelay)

        logTimerFailure(
          state,
          className,
          timer,
          `retrying in ${retryDelay} seconds`,
          asError(error),
        )
      }
    }
  }

  await syncAlarmToTimers(storage)
}

function storeNextAttempt(
  kv: SyncKvStorage,
  timer: StoredTimer,
  delaySeconds: number,
): string {
  const dueAt = Date.now() + delaySeconds * 1000
  const key = nextTimerKey(kv, dueAt)
  kv.put(key, { ...timer, dueAt, attempt: timer.attempt + 1 })

  return key
}

/** Runs every waiting timer in due order without checking the test clock. */
export async function runAllTimers(context: TimerExecution): Promise<void> {
  const { className, instance, state, runInScope } = context
  const { storage } = state
  const { kv } = storage
  let count = 0

  // A timer that an alarm is running has its next attempt in storage.
  await alarmRuns.get(state)

  try {
    while (true) {
      const next = firstTimer(kv)

      if (next === undefined) break

      if (count === maxRunTimersCount) {
        throw new Error(
          `runTimers() reached ${maxRunTimersCount} timers with work still waiting. Check for timers that keep scheduling each other.`,
        )
      }

      count += 1
      kv.delete(next.key)

      try {
        await runInScope(() => invokeTimer(instance, className, next.timer))
      } catch (error) {
        if (!missingRecord(error)) throw error

        logTimerFailure(state, className, next.timer, 'dropped', error)
      }
    }
  } finally {
    if (count > 0) await syncAlarmToTimers(storage)
  }
}

async function invokeTimer(
  instance: object,
  className: string,
  timer: StoredTimer,
): Promise<void> {
  if (timer.attempt > maxTimerRetries + 1) {
    throw new Error(
      `${className}.${timer.method}() used all its attempts without a recorded result.`,
    )
  }

  if (isReservedMethod(timer.method)) {
    throw new TypeError(
      `${className}.${timer.method}() is reserved and cannot be run as a timer.`,
    )
  }

  const method: unknown = Reflect.get(instance, timer.method)

  if (typeof method !== 'function') {
    throw new TypeError(
      `${className}.${timer.method}() does not exist on ${className}.`,
    )
  }

  await Reflect.apply(method, instance, [...timer.args])
}

function missingRecord(error: unknown): error is Error {
  return error instanceof Error && error.name === 'RecordNotFound'
}

function asError(error: unknown): Error {
  if (error instanceof Error) return error

  return new Error(
    typeof error === 'string' ? error : 'The timer threw a non-Error value.',
  )
}

function logTimerFailure(
  state: DurableObjectState,
  className: string,
  timer: StoredTimer,
  action: string,
  error: Error,
): void {
  const objectName = state.id.name ?? String(state.id)

  // eslint-disable-next-line no-console -- Report timer failures to the Worker log.
  console.error(
    `Timer ${className}(${objectName}).${timer.method}, attempt ${timer.attempt}: ${action}.`,
    error,
  )
}
