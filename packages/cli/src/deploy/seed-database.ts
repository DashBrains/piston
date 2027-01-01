import { type DeployedSeedTarget } from '../database/deployed-seed-config.js'
import { hasSeedFile, runSeeds, seedFile } from '../database/seed.js'
import { deployedApplication, liveDatabase } from './deployed-application.js'
import { resolveEnvironment } from './environment.js'
import { readMigrationStatus } from './migrations.js'
import { databaseName } from './resource-api.js'
import { terminal } from './terminal.js'

const partialWrites = 'Rows that the seed already wrote remain.'

/** Runs seeds against the D1 database used by a deployed Worker. */
export async function seedDeployedDatabase(
  root: string,
  environment: string,
  yes: boolean,
  run: (
    root: string,
    target: DeployedSeedTarget,
  ) => Promise<void> = runDeployedSeeds,
): Promise<void> {
  const mode = resolveEnvironment(environment)

  if (!hasSeedFile(root)) {
    terminal.write(`No ${seedFile} file.`)

    return
  }

  const application = await deployedApplication(root, mode)
  const { account, cf, worker } = application
  const databaseId = liveDatabase(application)

  const { pending } = await readMigrationStatus({
    cf,
    root,
    worker,
    id: databaseId,
  })

  if (pending.length > 0) {
    const noun = pending.length === 1 ? 'migration' : 'migrations'

    throw new Error(
      `${pending.length} pending ${noun}. Run piston db migrate ${mode} first.`,
    )
  }

  const name = await databaseName(cf, databaseId)

  terminal.write(
    `Run ${seedFile} against D1 database ${name} in ${mode}, account ${account}.`,
  )

  if (!yes && !terminal.interactive) {
    throw new Error(
      'Pass --yes to seed a deployed database without a terminal.',
    )
  }

  if (!yes && !(await terminal.confirm('Seed this database?'))) {
    throw new Error('Cancelled. The seed did not run.')
  }

  await run(root, { account, environment: mode, databaseId })
}

export async function runDeployedSeeds(
  root: string,
  target: DeployedSeedTarget,
  run = runSeeds,
): Promise<never> {
  const interrupt = () => {
    process.stderr.write(`\nInterrupted. ${partialWrites}\n`)
    void exitSeed(130)
  }

  // Vite derives import.meta.env.DEV from NODE_ENV. Its plugin prefers this
  // account to the other variables that Cloudflare's tools accept.
  process.env.NODE_ENV = 'production'
  process.env.CLOUDFLARE_ACCOUNT_ID = target.account

  process.once('SIGINT', interrupt)

  try {
    await run(root, target)
    terminal.write(`Seeded database from ${seedFile}.`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`${message.trimEnd()}\n\n${partialWrites}\n`)

    return exitSeed(1)
  }

  return exitSeed(0)
}

async function exitSeed(status: number): Promise<never> {
  // Vite closes the seed Worker, but has no public hook to close its remote
  // binding proxy. Flush CLI output before exiting and releasing the proxy.
  await Promise.all([
    new Promise<void>((resolve) => process.stdout.write('', () => resolve())),
    new Promise<void>((resolve) => process.stderr.write('', () => resolve())),
  ])

  process.exit(status)
}
