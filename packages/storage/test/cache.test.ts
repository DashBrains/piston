import { env, withEnv } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cached, uncache } from '../src/cache/index.js'
import { createCacheTable } from './cache-fixture.js'

const { DB, CACHE, BUCKET } = env as {
  DB: D1Database
  CACHE: KVNamespace
  BUCKET: R2Bucket
}

const start = Date.parse('2026-01-01T00:00:00.123Z')

beforeEach(async () => {
  await DB.prepare('DROP TABLE IF EXISTS cached_values').run()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(start)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe.each([
  { store: 'D1', bindings: { DB }, duration: '1 second', milliseconds: 1_000 },
  {
    store: 'KV',
    bindings: { DB, CACHE },
    duration: '1 minute',
    milliseconds: 60_000,
  },
] as const)('$store cache', ({ store, bindings, duration, milliseconds }) => {
  beforeEach(async () => {
    if (store === 'D1') await createCacheTable(DB)
  })

  test('round trips a miss and reuses the stored JSON on a hit', async () => {
    await withEnv(bindings, async () => {
      const input = { rates: [0, -0, false, ''] as const, omitted: undefined }
      const load = vi.fn(() => input)
      const first = await cached('rates', duration, load)

      expect(first).toStrictEqual({ rates: [0, 0, false, ''] })
      expect(first).not.toBe(input)
      expect(await cached('rates', duration, load)).toStrictEqual(first)
      expect(load).toHaveBeenCalledOnce()
    })
  })

  test('treats null as a hit and uncache removes it', async () => {
    await withEnv(bindings, async () => {
      const load = vi.fn(() => null)

      expect(await cached('null', duration, load)).toBeNull()
      expect(await cached('null', duration, load)).toBeNull()
      expect(load).toHaveBeenCalledOnce()

      await uncache('null')
      expect(await cached('null', duration, () => 'loaded')).toBe('loaded')
    })
  })

  test('propagates a load failure and leaves the key empty', async () => {
    await withEnv(bindings, async () => {
      const failure = new Error('Rates unavailable')

      const load = vi.fn(async () => {
        throw failure
      })

      await expect(cached('failed', duration, load)).rejects.toBe(failure)
      expect(await cached('failed', duration, () => 'retry')).toBe('retry')
    })
  })

  test('expires at the requested time measured from the completed load', async () => {
    await withEnv(bindings, async () => {
      const loadedAt = start + 120_000
      const put = store === 'KV' ? vi.spyOn(CACHE, 'put') : undefined

      await cached('expiry', duration, async () => {
        await Promise.resolve()
        vi.setSystemTime(loadedAt)

        return 'before'
      })

      if (store === 'KV') {
        expect(put).toHaveBeenCalledWith('expiry', '"before"', {
          expirationTtl: 60,
          metadata: { expiresAt: loadedAt + milliseconds },
        })
      }

      const load = vi.fn(() => 'after')
      vi.setSystemTime(loadedAt + milliseconds - 1)
      expect(await cached('expiry', duration, load)).toBe('before')
      expect(load).not.toHaveBeenCalled()

      vi.setSystemTime(loadedAt + milliseconds)

      if (store === 'KV') {
        // The native entry is still present, so this miss uses its metadata.
        expect(await CACHE.get('expiry')).toBe('"before"')
      }

      expect(await cached('expiry', duration, load)).toBe('after')
      expect(load).toHaveBeenCalledOnce()
    })
  })

  test('checks keys by UTF-8 bytes and refuses empty keys before loading', async () => {
    await withEnv(bindings, async () => {
      const load = vi.fn(() => true)
      const key = 'é'.repeat(256)

      await expect(cached('', duration, load)).rejects.toThrow(
        '512 UTF-8 bytes',
      )

      await expect(cached(key + 'x', duration, load)).rejects.toThrow(
        '512 UTF-8 bytes',
      )

      await expect(uncache(key + 'x')).rejects.toThrow('512 UTF-8 bytes')
      expect(load).not.toHaveBeenCalled()

      expect(await cached(key, duration, load)).toBe(true)
    })
  })

  test('checks the storage limit on the UTF-8 bytes of the encoded value', async () => {
    await withEnv(bindings, async () => {
      const bytes = store === 'D1' ? 2_000_000 : 25 * 1024 * 1024
      const limit = store === 'D1' ? '2 MB' : '25 MiB'
      const input = 'é'.repeat(bytes / 2)

      await expect(cached('large', duration, () => input)).rejects.toThrow(
        `cached('large') exceeds the ${store === 'D1' ? 'D1 row' : 'Workers KV value'} limit of ${limit}`,
      )

      expect(await cached('large', duration, () => 'small')).toBe('small')
    })
  })
})

test('rejects invalid durations before loading and names the KV minimum', async () => {
  const load = vi.fn(() => true)

  await withEnv({ CACHE }, async () => {
    await expect(cached('ttl', '0 seconds', load)).rejects.toThrow(
      'greater than zero',
    )

    await expect(cached('ttl', '59 seconds', load)).rejects.toThrow(
      'at least 60 seconds',
    )

    // @ts-expect-error Tests runtime validation for a JavaScript caller.
    await expect(cached('ttl', '1 week', load)).rejects.toThrow(
      'seconds, minutes, hours or days',
    )
  })

  expect(load).not.toHaveBeenCalled()
})

test('refuses durations beyond the maximum timestamp in D1', async () => {
  const load = vi.fn(() => true)

  await withEnv({ DB }, async () => {
    await expect(cached('ttl', '9007199254740991 days', load)).rejects.toThrow(
      'too long',
    )
  })

  expect(load).not.toHaveBeenCalled()
})

test('refuses a duration above the Workers KV TTL limit before reading or loading', async () => {
  const load = vi.fn(() => true)

  await withEnv({ CACHE }, async () => {
    const read = vi.spyOn(CACHE, 'getWithMetadata')

    await expect(cached('ttl', '25000 days', load)).rejects.toThrow(
      new RangeError(
        'Workers KV limits a cache duration to 2,147,483,647 seconds.',
      ),
    )

    expect(read).not.toHaveBeenCalled()
    expect(load).not.toHaveBeenCalled()

    expect(await cached('ttl', '2147483647 seconds', load)).toBe(true)
    expect(await CACHE.get('ttl')).toBe('true')
  })
})

test.each([undefined, { owner: 'other' }])(
  'treats a KV entry with metadata %j as a miss',
  async (metadata) => {
    expect(Object.prototype.toString.call(CACHE)).toBe('[object KvNamespace]')
    await CACHE.put('foreign', 'not JSON', metadata && { metadata })

    const load = vi.fn(() => ({ owner: 'piston' }))

    expect(await cached('foreign', '1 minute', load)).toEqual({
      owner: 'piston',
    })

    expect(load).toHaveBeenCalledOnce()
  },
)

test('refuses an R2 binding named CACHE without touching its data', async () => {
  const message = 'The Worker binding CACHE must be a Workers KV namespace.'
  const load = vi.fn(() => true)
  await BUCKET.put('keep', 'R2 value')

  await withEnv({ CACHE: BUCKET, DB }, async () => {
    await expect(cached('keep', '1 minute', load)).rejects.toThrow(message)
    await expect(uncache('keep')).rejects.toThrow(message)
  })

  expect(load).not.toHaveBeenCalled()
  expect(await (await BUCKET.get('keep'))?.text()).toBe('R2 value')
})

test('reports both setup options without a binding', async () => {
  const message = /KV namespace named CACHE.*D1 database binding named DB/
  const load = vi.fn(() => true)

  await withEnv({}, async () => {
    await expect(cached('rates', '1 minute', load)).rejects.toThrow(message)
    await expect(uncache('rates')).rejects.toThrow(message)
  })

  expect(load).not.toHaveBeenCalled()
})

test('reports the two reserved Workers KV keys', async () => {
  await withEnv({ CACHE }, async () => {
    await expect(cached('.', '1 minute', () => true)).rejects.toThrow(
      'Workers KV',
    )

    await expect(uncache('..')).rejects.toThrow('Workers KV')
  })
})
