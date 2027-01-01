import * as z from 'zod'
import { databaseBinding } from '../database/binding.js'
import { migrationsDirectory } from '../migrations/directory.js'
import { readMigrations } from '../migrations/read.js'
import { cloudflareConfigFile } from '../worker-settings.js'
import { type BuildOutput } from './build-output.js'
import { type Cf, CfError } from './cf.js'
import { type LiveWorker } from './live-worker.js'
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

interface MigrationOptions {
  readonly cf: Cf
  readonly root: string
  readonly output: BuildOutput
  readonly live: LiveWorker | undefined
}

/** Returns whether it applied a migration. */
export async function migrateDatabase({
  cf,
  root,
  output: { worker },
  live,
}: MigrationOptions): Promise<boolean> {
  const migrations = await readMigrations(root)

  if (migrations.length === 0) return false

  const id = worker.env[databaseBinding]?.id

  if (!id)
    throw new Error('The build did not resolve an ID for the DB binding.')

  const applied = await readLedger(cf, id)

  const names = migrations.map(({ name }) => name)
  const pending = names.filter((name) => !applied.has(name))

  if (pending.length === 0) return false

  requireAppliedFiles(worker.name, applied, names)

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
  applied: ReadonlySet<string>,
  names: readonly string[],
): void {
  const unknown = [...applied].filter((name) => !names.includes(name))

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

async function readLedger(cf: Cf, id: string): Promise<Set<string>> {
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

async function appliedMigrations(cf: Cf, id: string): Promise<Set<string>> {
  const [{ results: tables }] = await cf.read(
    'd1 query',
    [
      id,
      '--sql',
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = '${ledger}'`,
    ],
    queryResult,
  )

  if (tables.length === 0) return new Set()

  const [{ results }] = await cf.read(
    'd1 query',
    [id, '--sql', `SELECT name FROM ${ledger}`],
    queryResult,
  )

  return new Set(results.map(({ name }) => name))
}

async function firstUnapplied(
  cf: Cf,
  id: string,
  pending: readonly string[],
): Promise<string | undefined> {
  try {
    const applied = await appliedMigrations(cf, id)

    return pending.find((name) => !applied.has(name))
  } catch {
    // A failed verification must not hide the error from D1.
    return undefined
  }
}
