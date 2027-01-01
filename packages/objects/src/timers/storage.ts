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

/**
 * The random part keeps a key from being used twice, so a timer that finishes
 * never deletes one that was stored after the object cleared its storage.
 */
export function nextTimerKey(kv: SyncKvStorage, dueAt: number): string {
  const paddedDue = String(Math.max(0, dueAt)).padStart(dueDigits, '0')
  const duePrefix = `${timerPrefix}${paddedDue}:`
  const [last] = kv.list({ prefix: duePrefix, reverse: true, limit: 1 })

  const lastSequence = last?.[0].slice(
    duePrefix.length,
    duePrefix.length + sequenceDigits,
  )

  const sequence = lastSequence === undefined ? 0 : Number(lastSequence) + 1
  const paddedSequence = String(sequence).padStart(sequenceDigits, '0')

  return `${duePrefix}${paddedSequence}:${crypto.randomUUID()}`
}

export function hasDueTimer({ kv }: DurableObjectStorage): boolean {
  const first = firstTimer(kv)

  return first !== undefined && first.timer.dueAt <= Date.now()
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

/** Stores a timer with its alarm, and waits until both are on disk. */
export async function storeTimer(
  storage: DurableObjectStorage,
  className: string,
  timer: StoredTimer,
): Promise<void> {
  const { kv } = storage
  rejectModelRecords(timer.args, className, timer.method)

  try {
    kv.put(nextTimerKey(kv, timer.dueAt), timer)
  } catch (error) {
    const detail = error instanceof Error ? ` ${error.message}` : ''

    throw new TypeError(
      `Cannot store arguments for ${className}.${timer.method}() in laterIn().${detail}`,
      { cause: error },
    )
  }

  // Cloudflare commits writes without an await between them as one. Reading the
  // current alarm here first could leave a timer on disk without an alarm.
  const earliest = firstTimer(kv)?.timer.dueAt ?? timer.dueAt
  await storage.setAlarm(earliest)
  await storage.sync()
}

/** Aligns the alarm with the earliest waiting timer and waits for the disk. */
export async function syncAlarmToTimers(
  storage: DurableObjectStorage,
): Promise<void> {
  const current = await storage.getAlarm()
  const earliest = firstTimer(storage.kv)?.timer.dueAt

  if (earliest === undefined) {
    if (current !== null) await storage.deleteAlarm()
  } else if (current !== earliest) {
    await storage.setAlarm(earliest)
  }

  await storage.sync()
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

  if (ArrayBuffer.isView(value)) return

  const entries: Iterable<unknown> =
    value instanceof Map
      ? [...value.keys(), ...value.values()]
      : value instanceof Set
        ? value
        : Object.values(value)

  for (const entry of entries) {
    rejectModelRecords(entry, className, method, seen)
  }
}
