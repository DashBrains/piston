import path from 'node:path'
import { runningLocalServer } from '../local-server.js'
import { applyMigrations } from '../migrations/apply.js'
import { readMigrations } from '../migrations/read.js'
import { clearDurableObjects, durableObjectClasses } from './durable-objects.js'
import { emptyDatabase } from './empty-database.js'
import { openDatabase } from './open-database.js'
import { hasSeedFile, runSeeds, seedFile } from './seed.js'
import { databaseWorkerConfig } from './worker-config.js'

/**
 * Empties the local database, clears this Worker's local Durable Objects,
 * applies every migration and runs `db/seeds.ts` when present. Leaves other
 * local storage (KV, R2, cache, queues and other Workers) intact.
 */
export async function reset(root: string): Promise<void> {
  const migrations = await readMigrations(root)
  const { worker, binding } = await databaseWorkerConfig(root)
  const objects = durableObjectClasses(root, worker)
  const hasObjects = objects.length > 0
  const folder = path.join(root, '.cloudflare/state/v3')

  if (hasObjects) {
    const server = runningLocalServer(root)

    if (server !== undefined) {
      throw new Error(
        `Stop the local development server (process ${server}) before running piston db reset, because this application has Durable Objects.`,
      )
    }

    clearDurableObjects(folder, worker.name, objects)
  }

  const { database, close } = await openDatabase({
    worker,
    id: binding.id,
    folder,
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
          `${formatFailure(cause)}\n${failureState(applied, migrations.length, hasObjects)}.`,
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
        `${formatFailure(cause)}\n${failureState(migrations.length, migrations.length, hasObjects)}, but ${seedFile} did not finish.`,
        { cause },
      )
    }
  }

  process.stdout.write(`${summary(migrations.length, seeded, hasObjects)}\n`)
}

function formatFailure(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : String(cause)

  return message.trimEnd()
}

/** Says what the local state holds after a step failed. */
function failureState(
  applied: number,
  total: number,
  hasObjects: boolean,
): string {
  const done = ['the database was emptied']

  if (hasObjects) done.push('Durable Objects were cleared')

  if (total > 0) {
    const count = applied === total ? total : `${applied} of ${total}`
    done.push(`${count} ${total === 1 ? 'migration' : 'migrations'} ran`)
  }

  return sentence(done)
}

function summary(
  migrations: number,
  seeded: boolean,
  hasObjects: boolean,
): string {
  const done = ['reset database']

  if (hasObjects) done.push('cleared Durable Objects')

  if (migrations > 0) {
    done.push(
      `applied ${migrations} ${migrations === 1 ? 'migration' : 'migrations'}`,
    )
  }

  if (seeded) done.push(`seeded from ${seedFile}`)

  return `${sentence(done)}.`
}

function sentence(parts: readonly string[]): string {
  const text = new Intl.ListFormat('en-GB').format(parts)

  return text.charAt(0).toUpperCase() + text.slice(1)
}
