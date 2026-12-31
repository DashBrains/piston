import { statSync } from 'node:fs'
import path from 'node:path'
import { type LocalDatabase, openDatabase } from '../database/open-database.js'
import { databaseWorkerConfig } from '../database/worker-config.js'
import { type Migration, readMigrations } from './read.js'

/** Returns migration file names in `db/migrate/` not yet applied to local D1. */
export async function pendingMigrations(root: string): Promise<string[]> {
  const migrations = await readMigrations(root)

  if (migrations.length === 0) return []

  const folder = path.join(root, '.cloudflare/state/v3')

  // No local state exists yet, so none of the migrations have been applied.
  if (statSync(folder, { throwIfNoEntry: false }) === undefined) {
    return migrations.map(({ name }) => name)
  }

  const { worker, binding } = await databaseWorkerConfig(root)

  const { database, close } = await openDatabase({
    worker,
    id: binding.id,
    folder,
  })

  try {
    return await pendingInDatabase(database, migrations)
  } finally {
    await close()
  }
}

/** Returns migration names missing from `d1_migrations` without creating it. */
export async function pendingInDatabase(
  database: LocalDatabase,
  migrations: readonly Migration[],
): Promise<string[]> {
  const table = await database
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'd1_migrations'",
    )
    .first<{ name: string }>()

  if (table === null) return migrations.map(({ name }) => name)

  const { results } = await database
    .prepare('SELECT name FROM d1_migrations')
    .all<{ name: string }>()

  const applied = new Set(results.map(({ name }) => name))

  return migrations
    .filter(({ name }) => !applied.has(name))
    .map(({ name }) => name)
}
