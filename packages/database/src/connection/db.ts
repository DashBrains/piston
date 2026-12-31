import { env } from 'cloudflare:workers'
import { type DrizzleD1Database, drizzle } from 'drizzle-orm/d1'

/**
 * Drizzle's client for D1. D1 rejects `BEGIN`, so `transaction()` would fail
 * when it runs. Use `batch()` to commit several writes together.
 */
export type Database = Omit<DrizzleD1Database, 'transaction'>

/** Returns the Drizzle client for the application's database. */
export function db(): Database {
  const { DB } = env as { DB?: D1Database }

  if (DB === undefined) {
    throw new Error(
      'This Worker has no D1 database named DB. Add piston() to vite.config.ts, or pistonTest() to vitest.config.ts.',
    )
  }

  return drizzle(DB)
}
