import path from 'node:path'
import { Miniflare } from 'miniflare'
import { databaseBinding } from '../database/binding.js'
import { databaseWorkerConfig } from '../database/worker-config.js'
import { readMigrations } from '../migrations/read.js'

/** Applies each pending migration to the local database in its own batch. */
export async function migrate(root: string): Promise<void> {
  const migrations = await readMigrations(root)

  if (migrations.length === 0) {
    process.stdout.write('No pending migrations.\n')

    return
  }

  const { worker, binding } = await databaseWorkerConfig(root)

  const miniflare = new Miniflare({
    resourcePersistencePath: path.join(root, '.cloudflare/state/v3'),
    workers: [
      {
        config: {
          name: worker.name,
          compatibilityDate: worker.compatibilityDate,
          compatibilityFlags: worker.compatibilityFlags,
          env: { [databaseBinding]: binding },
          manifest: {
            mainModule: 'worker.js',
            modules: {
              'worker.js': { type: 'esm', contents: 'export default {}' },
            },
          },
        },
      },
    ],
  })

  try {
    const database = await miniflare.getD1Database(databaseBinding)

    await database
      .prepare(
        `CREATE TABLE IF NOT EXISTS d1_migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE,
      applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
    )`,
      )
      .run()

    const applied = await database
      .prepare('SELECT name FROM d1_migrations')
      .all<{ name: string }>()

    const names = new Set(applied.results.map(({ name }) => name))
    const pending = migrations.filter(({ name }) => !names.has(name))

    const record = database.prepare(
      'INSERT INTO d1_migrations (name) VALUES (?)',
    )

    if (pending.length === 0) process.stdout.write('No pending migrations.\n')

    for (const { name, queries } of pending) {
      try {
        const statements = queries.map((sql) => database.prepare(sql))
        await database.batch([...statements, record.bind(name)])
      } catch (cause) {
        throw new Error(`db/migrate/${name}: ${String(cause)}`, { cause })
      }

      process.stdout.write(`Applied ${name}\n`)
    }
  } finally {
    await miniflare.dispose()
  }
}
