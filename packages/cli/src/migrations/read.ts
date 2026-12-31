import { statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { readD1Migrations } from '@cloudflare/vitest-plugin'
import { migrationsDirectory } from './directory.js'

export type Migration = Awaited<ReturnType<typeof readD1Migrations>>[number]

const transaction = 'BEGIN TRANSACTION'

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

/**
 * Reads an object's migrations. A file without a statement is left out, so that
 * an object does not record it as applied before someone writes its SQL.
 */
export async function readObjectMigrations(
  root: string,
  directory: string,
): Promise<Migration[]> {
  const migrations: Migration[] = []

  for (const { name, queries } of await readMigrations(root, directory)) {
    const file = `${directory}/${name}`

    // Wrangler's reader removes this text, even inside a trigger or a string.
    if ((await readFile(path.join(root, file), 'utf8')).includes(transaction)) {
      throw new Error(
        `${file}: Remove the text ${transaction}. Piston runs each migration in a transaction.`,
      )
    }

    const statements = queries.filter(hasStatement)

    if (statements.length > 0) migrations.push({ name, queries: statements })
  }

  return migrations
}

function hasStatement(sql: string): boolean {
  const withoutComments = sql.replace(/--.*|\/\*[\s\S]*?(?:\*\/|$)/g, '')

  return /[^\s;]/.test(withoutComments)
}
