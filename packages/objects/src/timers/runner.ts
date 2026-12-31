import { isReservedMethod } from '../rpc/names.js'
import { firstTimer, nextTimerKey, syncAlarmToTimers } from './storage.js'
import { type StoredTimer } from './types.js'

// Matches retryDelay in packages/jobs/src/worker/delivery.ts.
const maxRetryDelaySeconds = 24 * 60 * 60
export const maxTimerRetries = 5
const maxRunTimersCount = 1000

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

export async function runDueTimers(context: TimerExecution): Promise<void> {
  const { className, instance, state, runInScope } = context
  const { storage } = state
  const { kv } = storage

  // A timer that comes due meanwhile gets its own alarm, with its own limits.
  const startedAt = Date.now()

  while (true) {
    const next = firstTimer(kv)

    if (next === undefined || next.timer.dueAt > startedAt) break

    const { key, timer } = next
    const hasRetry = timer.attempt <= maxTimerRetries
    let retryDelay = 0
    let retryKey: string | undefined

    // Persist the retry before running so a reset such as ctx.abort() counts
    // this attempt and wakes the object again after the retry wait.
    storage.transactionSync(() => {
      kv.delete(key)

      if (hasRetry) {
        retryDelay = retryDelaySeconds(timer.attempt)
        const retryAt = Date.now() + retryDelay * 1000
        retryKey = nextTimerKey(kv, retryAt)

        kv.put(retryKey, {
          method: timer.method,
          args: timer.args,
          dueAt: retryAt,
          attempt: timer.attempt + 1,
        })
      }
    })

    await syncAlarmToTimers(storage)

    try {
      await runInScope(() => invokeTimer(instance, className, timer))

      if (retryKey !== undefined) kv.delete(retryKey)
    } catch (error) {
      if (missingRecord(error)) {
        if (retryKey !== undefined) kv.delete(retryKey)

        logTimerFailure(state, className, timer, 'dropped', error)
      } else if (hasRetry) {
        logTimerFailure(
          state,
          className,
          timer,
          `retrying in ${retryDelay} seconds`,
          asError(error),
        )
      } else {
        logTimerFailure(
          state,
          className,
          timer,
          `failed after ${maxTimerRetries} retries`,
          asError(error),
        )
      }
    }
  }

  await syncAlarmToTimers(storage)
}

/** Runs every waiting timer in due order without checking the test clock. */
export async function runAllTimers(context: TimerExecution): Promise<void> {
  const { className, instance, state, runInScope } = context
  const { storage } = state
  const { kv } = storage
  let count = 0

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
