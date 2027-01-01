import {
  type Duration,
  millisecondsPerUnit,
  parseDuration,
} from '@pistonjs/core/duration'
import { inObjectTransaction } from './rpc/current-object.js'
import { type ObjectResult, objectResult } from './rpc/result.js'

export type CacheDuration = Duration

const prefix = '~piston:cache:'
const sweepInterval = millisecondsPerUnit.minute

interface Entry<T> {
  readonly expiresAt: number
  readonly value: T
}

export class ObjectCache {
  readonly #refreshes = new Map<string, Promise<unknown>>()
  #sweepAt = 0

  constructor(private readonly storage: DurableObjectStorage) {}

  async read<T>(
    key: string,
    duration: CacheDuration,
    load: () => T | PromiseLike<T>,
  ): Promise<ObjectResult<T>> {
    const now = Date.now()
    const milliseconds = parseDuration(duration, 'A cache duration')
    const kv = this.storage.kv

    if (now >= this.#sweepAt) this.#sweep(kv, now)

    const storageKey = prefix + key
    const entry = kv.get<Entry<ObjectResult<T>>>(storageKey)

    if (entry !== undefined && entry.expiresAt > now) return entry.value

    const refresh = async (): Promise<ObjectResult<T>> => {
      // The first caller gets the same copy that later callers read from storage.
      const value = structuredClone(
        objectResult(await load()),
      ) as ObjectResult<T>

      kv.put(storageKey, { expiresAt: Date.now() + milliseconds, value })

      return value
    }

    // A transaction blocks the event that started a shared refresh, so waiting
    // for that refresh would never end.
    if (inObjectTransaction()) return refresh()

    // Each application key identifies one result type in this object.
    const pending = this.#refreshes.get(storageKey) as
      Promise<ObjectResult<T>> | undefined

    if (pending !== undefined) return pending

    const shared = Promise.resolve().then(refresh)
    this.#refreshes.set(storageKey, shared)

    try {
      return await shared
    } finally {
      this.#refreshes.delete(storageKey)
    }
  }

  #sweep(kv: SyncKvStorage, now: number): void {
    const expired: string[] = []

    for (const [key, entry] of kv.list<Entry<unknown>>({ prefix })) {
      if (entry.expiresAt <= now) expired.push(key)
    }

    for (const key of expired) kv.delete(key)
    this.#sweepAt = now + sweepInterval
  }
}
