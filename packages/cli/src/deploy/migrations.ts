import * as z from 'zod'
import { databaseBinding } from '../database/binding.js'
import { migrationsDirectory } from '../migrations/directory.js'
import { readMigrations } from '../migrations/read.js'
import { type BuildOutput } from './build-output.js'
import { type Cf, CfError } from './cf.js'
import { type LiveWorker } from './live-worker.js'
import { type DeployTerminal } from './terminal.js'

const ledger = 'd1_migrations'

const queryResult = z.tuple([
  z.object({
    success: z.literal(true),
    results: z.array(z.object({ name: z.string() })),
  }),
])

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
  readonly terminal: DeployTerminal
}

export async function migrateDatabase({
  cf,
  root,
  output: { worker },
  live,
  terminal,
}: MigrationOptions): Promise<void> {
  const migrations = await readMigrations(root)

  if (migrations.length === 0) return

  const id = worker.env[databaseBinding]?.id

  if (!id)
    throw new Error('The build did not resolve an ID for the DB binding.')

  const applied = await appliedMigrations(cf, id)

  const pending = migrations
    .map(({ name }) => name)
    .filter((name) => !applied.has(name))

  if (pending.length === 0) return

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
        ? 'The Worker has not been published.'
        : 'The old code is still live.'

    const detail =
      cause instanceof CfError
        ? (cause.detail ?? cause.message)
        : cause instanceof Error
          ? cause.message
          : String(cause)

    throw new Error(`D1 migrations failed${location}. ${detail}\n${liveCode}`, {
      cause,
    })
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
