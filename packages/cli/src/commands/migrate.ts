import path from 'node:path'
import { openDatabase } from '../database/open-database.js'
import { databaseWorkerConfig } from '../database/worker-config.js'
import { applyMigrations } from '../migrations/apply.js'
import { readMigrations } from '../migrations/read.js'

/** Applies the pending migrations to the local database. */
export async function migrate(root: string): Promise<void> {
  const migrations = await readMigrations(root)
  let applied = 0

  if (migrations.length > 0) {
    const { worker, binding } = await databaseWorkerConfig(root)

    const { database, close } = await openDatabase({
      worker,
      id: binding.id,
      folder: path.join(root, '.cloudflare/state/v3'),
    })

    try {
      await applyMigrations(database, migrations, (name) => {
        applied += 1
        process.stdout.write(`Applied ${name}\n`)
      })
    } finally {
      await close()
    }
  }

  if (applied === 0) process.stdout.write('No pending migrations.\n')
}
