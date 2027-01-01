import { env } from 'cloudflare:workers'
import {
  type Duration,
  millisecondsPerUnit,
  parseDuration,
} from '../duration.js'
import { d1RowBytes, d1SizeError, deleteD1, readD1, writeD1 } from './d1.js'
import { type JsonInput, type JsonValue, encodeValue } from './json.js'

export type { JsonValue } from './json.js'

const encoder = new TextEncoder()
const kvValueBytes = 25 * 1024 * 1024
const kvMaxTtlSeconds = 2_147_483_647
const keyBytes = 512

type CacheStore =
  | { readonly kind: 'kv'; readonly namespace: KVNamespace }
  | { readonly kind: 'd1'; readonly database: D1Database }

type Load<T> = () => T | PromiseLike<T>

// A loader that returns JSON keeps its own type. Another one is compared with
// the JSON form of its value, so that the error shows the wrong property.
type JsonLoad<T> = [T] extends [JsonInput<T>] ? unknown : Load<JsonInput<T>>

/** Reads a cached JSON value or loads and stores it for the given duration. */
export function cached<T>(
  key: string,
  duration: Duration,
  load: Load<T> & NoInfer<JsonLoad<T>>,
): Promise<T>

// For generic callers, whose type parameter the check above cannot resolve.
export function cached<T extends JsonValue>(
  key: string,
  duration: Duration,
  load: Load<T>,
): Promise<T>

export async function cached<T>(
  key: string,
  duration: Duration,
  load: Load<T>,
): Promise<T> {
  const store = cacheStore(key)
  const milliseconds = parseDuration(duration, 'A cache duration')
  const seconds = milliseconds / millisecondsPerUnit.second

  if (milliseconds === 0) {
    throw new RangeError('A cache duration must be greater than zero.')
  }

  if (store.kind === 'kv') {
    if (seconds < 60) {
      throw new RangeError(
        'Workers KV requires a cache duration of at least 60 seconds.',
      )
    }

    if (seconds > kvMaxTtlSeconds) {
      throw new RangeError(
        'Workers KV limits a cache duration to 2,147,483,647 seconds.',
      )
    }
  }

  if (!Number.isSafeInteger(Date.now() + milliseconds)) {
    throw new RangeError(
      'The cache duration is too long. Use a shorter duration.',
    )
  }

  const saved =
    store.kind === 'kv'
      ? await readKV(store.namespace, key)
      : await readD1(store.database, key)

  // A key identifies one result type in the application.
  if (saved !== null) return JSON.parse(saved) as T

  const value = encodeValue(await load(), key)
  const bytes = encoder.encode(value).byteLength
  const now = Date.now()
  const expiresAt = now + milliseconds

  if (store.kind === 'kv') {
    if (bytes > kvValueBytes) {
      throw new RangeError(
        `cached('${key}') exceeds the Workers KV value limit of 25 MiB.`,
      )
    }

    await store.namespace.put(key, value, {
      expirationTtl: seconds,
      metadata: { expiresAt },
    })
  } else {
    if (bytes > d1RowBytes) throw d1SizeError(key)

    await writeD1(store.database, key, { value, expiresAt, now })
  }

  return JSON.parse(value) as T
}

/** Removes a value from the application's cache. */
export async function uncache(key: string): Promise<void> {
  const store = cacheStore(key)

  if (store.kind === 'kv') {
    await store.namespace.delete(key)
  } else {
    await deleteD1(store.database, key)
  }
}

function cacheStore(key: string): CacheStore {
  if (
    typeof key !== 'string' ||
    key.length === 0 ||
    encoder.encode(key).byteLength > keyBytes
  ) {
    throw new RangeError(
      'A cache key must be a non-empty string of at most 512 UTF-8 bytes.',
    )
  }

  const { CACHE, DB } = env as { CACHE?: unknown; DB?: D1Database }

  if (CACHE !== undefined) {
    if (Object.prototype.toString.call(CACHE) !== '[object KvNamespace]') {
      throw new TypeError(
        'The Worker binding CACHE must be a Workers KV namespace.',
      )
    }

    if (key === '.' || key === '..') {
      throw new RangeError(
        "Workers KV does not allow '.' or '..' as cache keys.",
      )
    }

    return { kind: 'kv', namespace: CACHE as KVNamespace }
  }

  if (DB !== undefined) return { kind: 'd1', database: DB }

  throw new Error(
    'This Worker has no cache binding. Declare a Workers KV namespace named CACHE in cloudflare.config.ts or add a D1 database binding named DB.',
  )
}

async function readKV(
  namespace: KVNamespace,
  key: string,
): Promise<string | null> {
  const { value, metadata } = await namespace.getWithMetadata<{
    expiresAt?: unknown
  }>(key, 'text')

  return typeof metadata?.expiresAt === 'number' &&
    metadata.expiresAt > Date.now()
    ? value
    : null
}
