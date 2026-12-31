import path from 'node:path'
import { applyMigrations } from '../migrations/apply.js'
import { readMigrations } from '../migrations/read.js'
import { deferForeignKeys } from '../migrations/rebuild.js'
import { type LocalDatabase, openDatabase } from './open-database.js'
import { hasSeedFile, runSeeds, seedFile } from './seed.js'
import { databaseWorkerConfig } from './worker-config.js'

interface SchemaObject {
  readonly type: 'table' | 'view' | 'trigger'
  readonly name: string
}

/**
 * Empties the local database, applies every migration and runs `db/seeds.ts`
 * when present. Leaves other local storage (KV, R2, Durable Objects) intact.
 */
export async function reset(root: string): Promise<void> {
  const migrations = await readMigrations(root)
  const { worker, binding } = await databaseWorkerConfig(root)

  const { database, close } = await openDatabase({
    worker,
    id: binding.id,
    folder: path.join(root, '.cloudflare/state/v3'),
  })

  try {
    await emptyDatabase(database)

    if (migrations.length > 0) {
      await applyMigrations(database, migrations)
    }
  } finally {
    await close()
  }

  const seeded = hasSeedFile(root)

  if (seeded) {
    await runSeeds(root)
  }

  process.stdout.write(`${summary(migrations.length, seeded)}\n`)
}

async function emptyDatabase(database: LocalDatabase): Promise<void> {
  const { results } = await database
    .prepare(
      `SELECT type, name FROM sqlite_master
       WHERE type IN ('view', 'trigger', 'table')
         AND name NOT LIKE 'sqlite_%'
         AND name NOT LIKE '_cf_%'`,
    )
    .all<SchemaObject>()

  const hasSequence =
    (await database
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'",
      )
      .first()) !== null

  if (results.length === 0 && !hasSequence) return

  const views = results.filter(({ type }) => type === 'view')
  const triggers = results.filter(({ type }) => type === 'trigger')
  const tables = results.filter(({ type }) => type === 'table')

  const statements = [
    deferForeignKeys,
    ...views.map(({ name }) => `DROP VIEW IF EXISTS ${quote(name)};`),
    ...triggers.map(({ name }) => `DROP TRIGGER IF EXISTS ${quote(name)};`),
    ...tables.map(({ name }) => `DROP TABLE IF EXISTS ${quote(name)};`),
    ...(hasSequence ? ['DELETE FROM sqlite_sequence;'] : []),
  ]

  await database.batch(statements.map((sql) => database.prepare(sql)))
}

function quote(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`
}

function summary(migrations: number, seeded: boolean): string {
  const noun = migrations === 1 ? 'migration' : 'migrations'

  if (migrations === 0 && !seeded) return 'Reset database.'
  if (migrations === 0) return `Reset database and seeded from ${seedFile}.`
  if (!seeded) return `Reset database and applied ${migrations} ${noun}.`

  return `Reset database, applied ${migrations} ${noun} and seeded from ${seedFile}.`
}
