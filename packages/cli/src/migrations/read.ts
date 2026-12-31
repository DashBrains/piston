import { statSync } from 'node:fs'
import path from 'node:path'
import { readD1Migrations } from '@cloudflare/vitest-plugin'
import { migrationsDirectory } from './directory.js'

export type Migration = Awaited<ReturnType<typeof readD1Migrations>>[number]

export async function readMigrations(
  root: string,
  directory: string = migrationsDirectory,
): Promise<Migration[]> {
  const folder = path.join(root, directory)

  if (statSync(folder, { throwIfNoEntry: false }) === undefined) return []

  const migrations = await readD1Migrations(folder)

  return migrations.map(({ name, queries }) => ({
    name,
    queries: queries.filter((query) => query.trim() !== ''),
  }))
}
