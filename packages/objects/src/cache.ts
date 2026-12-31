import { type ObjectResult, objectResult } from './rpc/result.js'

const millisecondsPerUnit = {
  second: 1000,
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
}

type Unit = keyof typeof millisecondsPerUnit
export type CacheDuration = `${bigint} ${Unit | `${Unit}s`}`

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
    const milliseconds = parseDuration(duration, now)
    const kv = this.storage.kv

    if (now >= this.#sweepAt) this.#sweep(kv, now)

    const storageKey = prefix + key
    const entry = kv.get<Entry<ObjectResult<T>>>(storageKey)

    if (entry !== undefined && entry.expiresAt > now) return entry.value

    // Each application key identifies one result type in this object.
    const pending = this.#refreshes.get(storageKey) as
      Promise<ObjectResult<T>> | undefined

    if (pending !== undefined) return pending

    const refresh = Promise.resolve().then(async () => {
      // The first caller gets the same copy that later callers read from storage.
      const value = structuredClone(
        objectResult(await load()),
      ) as ObjectResult<T>

      kv.put(storageKey, { expiresAt: Date.now() + milliseconds, value })

      return value
    })

    this.#refreshes.set(storageKey, refresh)

    try {
      return await refresh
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

function parseDuration(duration: CacheDuration, now: number): number {
  const match = /^(\d+) (second|minute|hour|day)s?$/.exec(duration)
  const unit = match?.[2] as Unit | undefined

  if (unit === undefined) {
    throw new TypeError(
      'A cache duration must be a whole number of seconds, minutes, hours or days.',
    )
  }

  const milliseconds = Number(match?.[1]) * millisecondsPerUnit[unit]

  if (!Number.isSafeInteger(now + milliseconds)) {
    throw new RangeError(
      'The cache duration is too long. Use a shorter duration.',
    )
  }

  return milliseconds
}
