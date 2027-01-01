import { env, withEnv } from 'cloudflare:workers'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { cached, uncache } from '../src/cache/index.js'
import { createCacheTable } from './cache-fixture.js'

const { DB } = env as { DB: D1Database }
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

test('tells the caller how to install the missing D1 table', async () => {
  await withEnv({ DB }, async () => {
    const message = 'Run piston generate cache and piston db migrate.'
    const load = vi.fn(() => true)

    await expect(cached('rates', '1 second', load)).rejects.toThrow(message)
    await expect(uncache('rates')).rejects.toThrow(message)
    expect(load).not.toHaveBeenCalled()
  })
})

test('names the key and limit when D1 reports an oversized row', async () => {
  await createCacheTable(DB)

  // Local D1 allows larger rows. Inject its SQL error at the write boundary.
  await DB.prepare(
    `
    CREATE TRIGGER limit_row BEFORE INSERT ON cached_values
    WHEN NEW.key = 'large-row'
    BEGIN
      SELECT RAISE(ABORT, 'string or blob too big');
    END
  `,
  ).run()

  await withEnv({ DB }, async () => {
    await expect(cached('large-row', '1 second', () => true)).rejects.toThrow(
      "cached('large-row') exceeds the D1 row limit of 2 MB",
    )

    expect(
      await DB.prepare('SELECT count(*) AS total FROM cached_values').first(
        'total',
      ),
    ).toBe(0)
  })
})

test.each([200, 2_000])(
  'sweeps ten primary-key candidates from %s rows with bounded reads',
  async (size) => {
    await createCacheTable(DB)
    const firstId = 101
    const lastId = firstId + size - 1

    await DB.prepare(
      `
    WITH RECURSIVE ids(id) AS (
      VALUES (?2) UNION ALL SELECT id + 1 FROM ids WHERE id < ?3
    )
    INSERT INTO cached_values (id, key, value, expires_at, created_at, updated_at)
    SELECT id, id, 'true', CASE WHEN id % 2 = 0 THEN ?1 + 1000 ELSE ?1 END, ?1, ?1
    FROM ids
  `,
    )
      .bind(start, firstId, lastId)
      .run()

    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    const batch = vi.spyOn(DB, 'batch')
    await withEnv({ DB }, () => cached('new', '1 second', () => true))

    const { results } = await DB.prepare(
      'SELECT id FROM cached_values ORDER BY id',
    ).all<{ id: number }>()

    const sampleStart = firstId + size / 2

    const deleted = Array.from(
      { length: 5 },
      (_, index) => sampleStart + index * 2,
    )

    const remaining = Array.from(
      { length: size + 1 },
      (_, index) => index + firstId,
    ).filter((id) => !deleted.includes(id))

    expect(results.map(({ id }) => id)).toEqual(remaining)
    expect(batch).toHaveBeenCalledOnce()

    const writes: D1Result[] | undefined = await batch.mock.results[0]?.value

    const rowsRead = writes?.reduce(
      (total, { meta }) => total + meta.rows_read,
      0,
    )

    // Count the full batch, including the upsert and the cleanup's bookkeeping.
    expect(rowsRead).toBeGreaterThanOrEqual(10)
    expect(rowsRead).toBeLessThanOrEqual(32)
  },
)

test('two D1 misses both load, even if uncache runs before they finish', async () => {
  await createCacheTable(DB)

  await withEnv({ DB }, async () => {
    const release = Promise.withResolvers<void>()

    const load = vi.fn(async () => {
      await release.promise

      return 'fresh'
    })

    const first = cached('race', '1 minute', load)
    const second = cached('race', '1 minute', load)

    try {
      await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2))
      await uncache('race')
    } finally {
      release.resolve()
      await Promise.all([first, second])
    }

    expect(await cached('race', '1 minute', () => 'new')).toBe('fresh')

    expect(
      await DB.prepare('SELECT count(*) AS total FROM cached_values').first(
        'total',
      ),
    ).toBe(1)
  })
})
