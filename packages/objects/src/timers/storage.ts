import { isRecord } from '../rpc/result.js'
import { type StoredTimer } from './types.js'

export const timerPrefix = '~piston:timer:'

// Number.MAX_SAFE_INTEGER has 16 decimal digits, so zero-padded timestamps sort
// lexicographically in due-time order.
const dueDigits = 16
const sequenceDigits = 10

export interface TimerRecord {
  readonly key: string
  readonly timer: StoredTimer
}

export function nextTimerKey(kv: SyncKvStorage, dueAt: number): string {
  const paddedDue = String(Math.max(0, dueAt)).padStart(dueDigits, '0')
  const duePrefix = `${timerPrefix}${paddedDue}:`
  const [last] = kv.list({ prefix: duePrefix, reverse: true, limit: 1 })

  const sequence =
    last === undefined ? 0 : Number(last[0].slice(duePrefix.length)) + 1

  return `${duePrefix}${String(sequence).padStart(sequenceDigits, '0')}`
}

export function firstTimer(kv: SyncKvStorage): TimerRecord | undefined {
  for (const [key, timer] of kv.list<StoredTimer>({
    prefix: timerPrefix,
    limit: 1,
  })) {
    return { key, timer }
  }

  return undefined
}

export function storeTimer(
  kv: SyncKvStorage,
  className: string,
  timer: StoredTimer,
): string {
  rejectModelRecords(timer.args, className, timer.method)
  const key = nextTimerKey(kv, timer.dueAt)

  try {
    kv.put(key, timer)
  } catch (error) {
    const detail = error instanceof Error ? ` ${error.message}` : ''

    throw new TypeError(
      `Cannot store arguments for ${className}.${timer.method}() in laterIn().${detail}`,
      { cause: error },
    )
  }

  return key
}

/** Moves the alarm earlier when needed without delaying an existing one. */
export async function ensureEarlierAlarm(
  storage: DurableObjectStorage,
): Promise<void> {
  const current = await storage.getAlarm()
  const earliest = firstTimer(storage.kv)?.timer.dueAt

  if (earliest === undefined) return

  if (current === null || earliest < current) {
    await storage.setAlarm(earliest)
  } else {
    await storage.sync()
  }
}

/** Aligns the alarm with the earliest waiting timer and flushes KV writes. */
export async function syncAlarmToTimers(
  storage: DurableObjectStorage,
): Promise<void> {
  const current = await storage.getAlarm()
  const earliest = firstTimer(storage.kv)?.timer.dueAt

  if (earliest === undefined) {
    if (current !== null) await storage.deleteAlarm()
    else await storage.sync()

    return
  }

  if (current !== earliest) await storage.setAlarm(earliest)
  else await storage.sync()
}

function rejectModelRecords(
  value: unknown,
  className: string,
  method: string,
  seen = new WeakSet<object>(),
): void {
  if (value === null || typeof value !== 'object') return
  if (seen.has(value)) return

  seen.add(value)

  if (isRecord(value)) {
    const recordName = value.constructor?.name

    const label =
      recordName && recordName !== 'Object'
        ? `${recordName} record`
        : 'model record'

    throw new TypeError(
      `Cannot pass a ${label} to ${className}.${method}() through laterIn(). Pass its ID instead.`,
    )
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      rejectModelRecords(item, className, method, seen)
    }

    return
  }

  if (value instanceof Map) {
    for (const [key, entry] of value) {
      rejectModelRecords(key, className, method, seen)
      rejectModelRecords(entry, className, method, seen)
    }

    return
  }

  if (value instanceof Set) {
    for (const item of value) {
      rejectModelRecords(item, className, method, seen)
    }

    return
  }

  const prototype: unknown = Object.getPrototypeOf(value)

  if (prototype !== Object.prototype && prototype !== null) return

  for (const entry of Object.values(value)) {
    rejectModelRecords(entry, className, method, seen)
  }
}
