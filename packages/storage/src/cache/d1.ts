interface CacheRow {
  readonly value: string
  readonly expires_at: number
}

interface CacheWrite {
  readonly value: string
  readonly expiresAt: number
  readonly now: number
}

export const d1RowBytes = 2_000_000

export function d1SizeError(key: string, cause?: unknown): RangeError {
  return new RangeError(
    `cached('${key}') exceeds the D1 row limit of 2 MB (2,000,000 bytes).`,
    { cause },
  )
}

export async function readD1(
  database: D1Database,
  key: string,
): Promise<string | null> {
  const row = await withCacheTable(() =>
    database
      .prepare('SELECT value, expires_at FROM cached_values WHERE key = ?')
      .bind(key)
      .first<CacheRow>(),
  )

  return row !== null && row.expires_at > Date.now() ? row.value : null
}

export async function writeD1(
  database: D1Database,
  key: string,
  { value, expiresAt, now }: CacheWrite,
): Promise<void> {
  const upsert = database
    .prepare(
      `
      INSERT INTO cached_values (key, value, expires_at, created_at, updated_at)
      VALUES (?1, ?2, ?3, ?4, ?4)
      ON CONFLICT(key) DO UPDATE SET
        value = excluded.value,
        expires_at = excluded.expires_at,
        updated_at = excluded.updated_at
    `,
    )
    .bind(key, value, expiresAt, now)

  // Separate MIN and MAX lookups let SQLite seek both ends of the primary key.
  const sweep = database
    .prepare(
      `
      DELETE FROM cached_values WHERE id IN (
        SELECT id FROM (
          SELECT id, expires_at FROM cached_values
          WHERE id >= (
            SELECT low + CAST((high - low + 1) * ?1 AS INTEGER)
            FROM (
              SELECT
                (SELECT MIN(id) FROM cached_values) AS low,
                (SELECT MAX(id) FROM cached_values) AS high
            )
          )
          ORDER BY id
          LIMIT 10
        )
        WHERE expires_at <= ?2
      )
    `,
    )
    .bind(Math.random(), now)

  try {
    await withCacheTable(() => database.batch([upsert, sweep]))
  } catch (cause) {
    // The rest of the row can take a value below the byte limit over it.
    if (matchesError(cause, /SQLITE_TOOBIG|string or blob too big/i)) {
      throw d1SizeError(key, cause)
    }

    throw cause
  }
}

export async function deleteD1(
  database: D1Database,
  key: string,
): Promise<void> {
  await withCacheTable(() =>
    database.prepare('DELETE FROM cached_values WHERE key = ?').bind(key).run(),
  )
}

async function withCacheTable<T>(query: () => Promise<T>): Promise<T> {
  try {
    return await query()
  } catch (cause) {
    if (matchesError(cause, /no such table:\s*(?:main\.)?cached_values\b/i)) {
      throw new Error(
        'The cached_values table does not exist. Run piston generate cache and piston db migrate.',
        { cause },
      )
    }

    throw cause
  }
}

function matchesError(error: unknown, pattern: RegExp): boolean {
  if (!(error instanceof Error)) return false

  return (
    pattern.test(error.message) ||
    (error.cause instanceof Error && pattern.test(error.cause.message))
  )
}
