import { type LocalDatabase } from '../database/open-database.js'
import { migrationsDirectory } from './directory.js'
import { type Migration } from './read.js'

/**
 * Applies each pending migration in its own batch and records it in the table
 * that Wrangler uses. A migration that fails leaves nothing behind.
 */
export async function applyMigrations(
  database: LocalDatabase,
  migrations: readonly Migration[],
  onApplied: (name: string) => void = () => {},
  directory: string = migrationsDirectory,
): Promise<void> {
  await database
    .prepare(
      `CREATE TABLE IF NOT EXISTS d1_migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE,
      applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
    )`,
    )
    .run()

  const { results } = await database
    .prepare('SELECT name FROM d1_migrations')
    .all<{ name: string }>()

  const applied = new Set(results.map(({ name }) => name))
  const record = database.prepare('INSERT INTO d1_migrations (name) VALUES (?)')

  for (const { name, queries } of migrations) {
    if (applied.has(name)) continue

    try {
      const statements = queries.map((sql) => database.prepare(sql))
      await database.batch([...statements, record.bind(name)])
    } catch (cause) {
      throw new Error(`${directory}/${name}: ${String(cause)}`, {
        cause,
      })
    }

    onApplied(name)
  }
}
