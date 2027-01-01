import { databaseBinding } from '../database/binding.js'
import { modelsWithoutMigration } from '../migrations/unwritten-changes.js'
import { cloudflareConfigFile } from '../worker-settings.js'
import { isSignedOut, selectAccount, signIn } from './account.js'
import { buildOutput, unconfiguredBindings } from './build-output.js'
import { type Cf, findCf } from './cf.js'
import { checkDestructiveChanges } from './destructive.js'
import {
  deployCommand,
  productionEnvironment,
  resolveEnvironment,
} from './environment.js'
import { type LiveWorker, liveVersion, liveWorker } from './live-worker.js'
import { migrateDatabase } from './migrations.js'
import { missingClassTransitions } from './object-classes.js'
import { objectMigrationsBinding } from './object-migrations.js'
import { planConnections } from './resource-plan.js'
import { confirmExisting, connectResources } from './resources.js'
import { checkSecrets } from './secrets.js'
import {
  productionInAccount,
  readProduction,
  requireSeparateResources,
} from './shared-resources.js'
import { terminal } from './terminal.js'

const newCodeIsLive = 'The new code is live.'

interface DeployOptions {
  readonly environment: string | undefined
  readonly allowDestructive: boolean
  readonly createResources: boolean
  readonly secretsFile: string | undefined
}

export async function deploy(
  root: string,
  options: DeployOptions,
): Promise<void> {
  const { allowDestructive, createResources, secretsFile } = options
  const environment = resolveEnvironment(options.environment)
  const cli = findCf(root)

  const declared =
    environment === productionEnvironment
      ? undefined
      : await readProduction(root)

  terminal.write(`Building the ${environment} Worker.`)
  const output = await buildOutput(root, environment)

  terminal.write('Checking the deployment.')

  if (Object.hasOwn(output.worker.env, objectMigrationsBinding)) {
    throw new Error(
      `${objectMigrationsBinding} is reserved by Piston. Remove it from ${cloudflareConfigFile}.`,
    )
  }

  const workerOverride = process.env.CLOUDFLARE_CI_OVERRIDE_WORKER_NAME

  // cf can override the artifact's Worker name in CI.
  if (workerOverride && workerOverride !== output.worker.name) {
    throw new Error(
      `CLOUDFLARE_CI_OVERRIDE_WORKER_NAME selects ${workerOverride}, but the build targets ${output.worker.name}. Set both to the same Worker before deploying.`,
    )
  }

  const account = await selectAccount(cli, output.account)
  const production = productionInAccount(declared, account)

  if (production?.name === output.worker.name) {
    throw new Error(
      `Production is also named ${production.name} in ${cloudflareConfigFile}, so this deploy would replace it. Name the Worker without -${environment}. Piston adds it.`,
    )
  }

  const cf = cli.forAccount(account)
  const unwritten = await modelsWithoutMigration(root)
  const live = await readLiveWorker(cf, output.worker.name)

  const problems = [
    ...(unwritten.length === 0
      ? []
      : [
          `Models need migrations for ${unwritten.join(', ')}. Run piston generate migration.`,
        ]),
    ...(await checkSecrets(cf, root, output, live !== undefined, secretsFile)),
    ...missingClassTransitions(output, live),
    ...unconfiguredBindings(output),
  ]

  if (problems.length > 0) throw new Error(problems.join('\n'))

  terminal.write('Looking up the Cloudflare resources.')
  const connections = await planConnections(cf, output, live)

  if (production !== undefined) {
    await requireSeparateResources({
      cf,
      environment,
      production,
      worker: output.worker,
      connections,
    })
  }

  // The checks below read the database, so it must be the application's own.
  await confirmExisting(connections, environment)

  const database = connections.find(
    ({ binding }) => binding === databaseBinding,
  )

  const { pending, objectBinding } = await checkDestructiveChanges({
    cf,
    root,
    output,
    live,
    databaseId: database?.id,
    allowDestructive,
  })

  await output.targetAccount(account)

  await connectResources({
    cf,
    output,
    connections,
    createResources,
  })

  if (objectBinding !== undefined) {
    output.worker.env[objectMigrationsBinding] = objectBinding
  }

  await output.writeWorker()

  const migrated = await migrateDatabase({ cf, output, live, pending })

  terminal.write('Publishing the Worker.')

  await publish({
    cf,
    name: output.worker.name,
    environment,
    before: live?.versionId,
    migrated,
    secretsFile,
  })
}

async function readLiveWorker(
  cf: Cf,
  name: string,
): Promise<LiveWorker | undefined> {
  try {
    return await liveWorker(cf, name)
  } catch (cause) {
    if (!isSignedOut(cause)) throw cause

    await signIn(cf)

    return liveWorker(cf, name)
  }
}

interface PublishOptions {
  readonly cf: Cf
  readonly name: string
  readonly environment: string
  readonly before: string | undefined
  readonly migrated: boolean
  readonly secretsFile: string | undefined
}

async function publish({
  cf,
  name,
  environment,
  before,
  migrated,
  secretsFile,
}: PublishOptions): Promise<void> {
  const notes = migrated ? ['Applied migrations stay applied.'] : []

  try {
    await cf.inherit('deploy', [
      '--prebuilt',
      '--no-provision',
      // cf refuses the build output of another Worker, such as a later build's.
      '--worker',
      name,
      ...(secretsFile === undefined ? [] : ['--secrets-file', secretsFile]),
    ])
  } catch (cause) {
    const state = await publicationState(cf, name, before)

    if (!terminal.interactive && state !== newCodeIsLive) {
      notes.push(
        `If Cloudflare wanted a confirmation, run ${deployCommand(environment)} once in a terminal.`,
      )
    }

    throw new Error([state, ...notes].join(' '), { cause })
  }

  let current: string | undefined

  try {
    current = await liveVersion(cf, name)
  } catch {
    // cf reported success, and only the extra check failed.
    return
  }

  // cf also exits with 0 when the developer answers no to one of its questions.
  if (current === before) {
    throw new Error(['Nothing was published.', ...notes].join(' '))
  }
}

async function publicationState(
  cf: Cf,
  name: string,
  before: string | undefined,
): Promise<string> {
  let current: string | undefined

  try {
    current = await liveVersion(cf, name)
  } catch {
    return 'Piston could not verify which version is live.'
  }

  if (current === undefined) return 'The Worker has no live version.'
  if (current === before) return 'The old code is still live.'

  return newCodeIsLive
}
