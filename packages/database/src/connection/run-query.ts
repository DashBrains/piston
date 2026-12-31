import { DrizzleQueryError } from 'drizzle-orm'
import { type Database, db } from './db.js'

/**
 * Runs a query of Piston's own, and fails with D1's error. Drizzle wraps that
 * in one whose message holds every value of the query, such as a token, and an
 * error message ends up in a log.
 */
export async function runQuery<T>(
  query: (database: Database) => PromiseLike<T>,
): Promise<T> {
  try {
    return await query(db())
  } catch (error) {
    if (!(error instanceof DrizzleQueryError)) throw error

    throw error.cause ?? new Error('D1 could not run a query.')
  }
}
