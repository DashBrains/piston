import { statSync } from 'node:fs'
import path from 'node:path'
import { readD1Migrations } from '@cloudflare/vitest-plugin'
import { migrationsDirectory } from './directory.js'

export async function readMigrations(
  root: string,
): ReturnType<typeof readD1Migrations> {
  const directory = path.join(root, migrationsDirectory)

  if (statSync(directory, { throwIfNoEntry: false }) === undefined) return []

  const migrations = await readD1Migrations(directory)

  return migrations.map(({ name, queries }) => ({
    name,
    queries: queries.filter((query) => query.trim() !== ''),
  }))
}
