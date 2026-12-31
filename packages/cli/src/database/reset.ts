import path from 'node:path'
import { applyMigrations } from '../migrations/apply.js'
import { readMigrations } from '../migrations/read.js'
import { emptyDatabase } from './empty-database.js'
import { openDatabase } from './open-database.js'
import { hasSeedFile, runSeeds, seedFile } from './seed.js'
import { databaseWorkerConfig } from './worker-config.js'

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

  let applied = 0

  try {
    await emptyDatabase(database)

    if (migrations.length > 0) {
      try {
        await applyMigrations(database, migrations, () => {
          applied += 1
        })
      } catch (cause) {
        throw new Error(
          `${formatFailure(cause)}\n${migrationFailureState(applied, migrations.length)}`,
          { cause },
        )
      }
    }
  } finally {
    await close()
  }

  const seeded = hasSeedFile(root)

  if (seeded) {
    try {
      await runSeeds(root)
    } catch (cause) {
      throw new Error(
        `${formatFailure(cause)}\n${seedFailureState(migrations.length)}`,
        { cause },
      )
    }
  }

  process.stdout.write(`${summary(migrations.length, seeded)}\n`)
}

function formatFailure(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : String(cause)

  return message.trimEnd()
}

function migrationFailureState(applied: number, total: number): string {
  const noun = total === 1 ? 'migration' : 'migrations'

  return `The database was emptied and ${applied} of ${total} ${noun} ran.`
}

function seedFailureState(migrations: number): string {
  if (migrations === 0) {
    return `The database was emptied, but ${seedFile} did not finish.`
  }

  const noun = migrations === 1 ? 'migration' : 'migrations'

  return `The database was emptied and ${migrations} ${noun} ran, but ${seedFile} did not finish.`
}

function summary(migrations: number, seeded: boolean): string {
  const noun = migrations === 1 ? 'migration' : 'migrations'

  if (migrations === 0 && !seeded) return 'Reset database.'
  if (migrations === 0) return `Reset database and seeded from ${seedFile}.`
  if (!seeded) return `Reset database and applied ${migrations} ${noun}.`

  return `Reset database, applied ${migrations} ${noun} and seeded from ${seedFile}.`
}
