import * as z from 'zod'
import { databaseTarget, migrationsDirectory } from '../migrations/directory.js'
import { readMigrations } from '../migrations/read.js'
import { cloudflareConfigFile } from '../worker-settings.js'
import { type Cf, CfError } from './cf.js'
import { deployedApplication, liveDatabase } from './deployed-application.js'
import { reportDestructiveChanges } from './destructive.js'
import { type LiveWorker } from './live-worker.js'
import { destructiveMigrations } from './migration-changes.js'
import { terminal } from './terminal.js'

const ledger = 'd1_migrations'

const queryResult = z.tuple([
  z.object({
    success: z.literal(true),
    results: z.array(z.object({ name: z.string() })),
  }),
])

const responseBody = z.object({
  errors: z.array(z.object({ message: z.string() })).min(1),
})

const applyResult = z.array(
  z.object({
    name: z.string(),
    status: z.enum(['✅', '❌']),
  }),
)

interface PlanOptions {
  readonly cf: Cf
  readonly root: string
  readonly worker: string
  readonly id: string | undefined
}

interface DatabaseMigrations {
  readonly pending: readonly string[]
  readonly changes: readonly string[]
}

export async function planDatabaseMigrations({
  cf,
  root,
  worker,
  id,
}: PlanOptions): Promise<DatabaseMigrations | undefined> {
  const migrations = await readMigrations(root)

  if (migrations.length === 0) return undefined

  const applied = id === undefined ? [] : await readLedger(cf, id)
  const appliedNames = new Set(applied)
  const names = migrations.map(({ name }) => name)
  const pending = names.filter((name) => !appliedNames.has(name))

  if (pending.length === 0) return undefined

  requireAppliedFiles(worker, applied, names)

  const changes =
    applied.length === 0
      ? []
      : await destructiveMigrations(root, databaseTarget, applied)

  return { pending, changes }
}

/** Applies pending migrations to a deployed environment without publishing. */
export async function migrateDeployedDatabase(
  root: string,
  environment: string,
  allowDestructive: boolean,
): Promise<void> {
  const application = await deployedApplication(root, environment)
  const databaseId = liveDatabase(application)

  const plan = await planDatabaseMigrations({
    cf: application.cf,
    root,
    worker: application.worker,
    id: databaseId,
  })

  if (plan === undefined) {
    terminal.write('No pending migrations.')

    return
  }

  reportDestructiveChanges({ allowDestructive, database: plan.changes })

  await migrateDatabase({
    cf: application.cf,
    databaseId,
    live: application.live,
    pending: plan.pending,
  })
}

interface MigrationOptions {
  readonly cf: Cf
  readonly databaseId: string | undefined
  readonly live: LiveWorker | undefined
  readonly pending: readonly string[]
}

/** Returns whether it applied a migration. */
export async function migrateDatabase({
  cf,
  databaseId: id,
  live,
  pending,
}: MigrationOptions): Promise<boolean> {
  if (pending.length === 0) return false

  if (!id)
    throw new Error('The build did not resolve an ID for the DB binding.')

  terminal.write(
    `Applying the database migrations:\n${pending.map((name) => `  ${name}`).join('\n')}`,
  )

  try {
    const results = await cf.read(
      'd1 migrations apply',
      [id, '--dir', migrationsDirectory],
      applyResult,
    )

    const failed = results.find(({ status }) => status === '❌')

    if (failed !== undefined) {
      throw new Error(
        `D1 reported a failure for ${failed.name} without an error message.`,
      )
    }
  } catch (cause) {
    const file = await firstUnapplied(cf, id, pending)

    const location =
      file === undefined ? '' : ` at ${migrationsDirectory}/${file}`

    const liveCode =
      live === undefined
        ? 'The Worker has not been published. Its resources exist now, so run the next deploy in a terminal, where it asks whether to use them.'
        : 'The old code is still live.'

    const detail =
      cause instanceof CfError
        ? d1Message(cause.detail ?? cause.message)
        : cause instanceof Error
          ? cause.message
          : String(cause)

    throw new Error(`D1 migrations failed${location}. ${detail}\n${liveCode}`, {
      cause,
    })
  }

  return true
}

/** Another project's Worker can have the same name and a database of its own. */
function requireAppliedFiles(
  worker: string,
  applied: readonly string[],
  names: readonly string[],
): void {
  const unknown = applied.filter((name) => !names.includes(name))

  if (unknown.length === 0) return

  throw new Error(
    `The database of the Worker ${worker} has migrations that are not in ${migrationsDirectory}: ${unknown.join(', ')}. Nothing was migrated.\nRestore these files if they belong to this application. If another project uses the name ${worker}, set another Worker name in ${cloudflareConfigFile}.`,
  )
}

/** `cf d1 migrations apply` puts D1's whole response in its message. */
function d1Message(detail: string): string {
  const body = /^Status code: \d+\nBody: ([\s\S]+)$/.exec(detail)?.[1]

  if (body === undefined) return detail

  try {
    const { errors } = responseBody.parse(JSON.parse(body))

    return errors.map(({ message }) => message).join('\n')
  } catch {
    return detail
  }
}

async function readLedger(cf: Cf, id: string): Promise<string[]> {
  try {
    return await appliedMigrations(cf, id)
  } catch (cause) {
    if (!(cause instanceof CfError)) throw cause

    throw new Error(
      `Piston cannot read the applied migrations of the D1 database ${id}. ${cause.detail ?? cause.message}`,
      { cause },
    )
  }
}

async function appliedMigrations(cf: Cf, id: string): Promise<string[]> {
  const [{ results: tables }] = await cf.read(
    'd1 query',
    [
      id,
      '--sql',
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = '${ledger}'`,
    ],
    queryResult,
  )

  if (tables.length === 0) return []

  const [{ results }] = await cf.read(
    'd1 query',
    [id, '--sql', `SELECT name FROM ${ledger} ORDER BY id`],
    queryResult,
  )

  return results.map(({ name }) => name)
}

async function firstUnapplied(
  cf: Cf,
  id: string,
  pending: readonly string[],
): Promise<string | undefined> {
  try {
    const applied = await appliedMigrations(cf, id)

    return pending.find((name) => !applied.includes(name))
  } catch {
    // A failed verification must not hide the error from D1.
    return undefined
  }
}
