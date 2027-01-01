import {
  applicationPackages,
  databasePackage,
} from '../application-packages.js'
import { modelsWithoutMigration } from '../migrations/unwritten-changes.js'
import { isSignedOut, selectAccount, signIn } from './account.js'
import { buildOutput, unconfiguredBindings } from './build-output.js'
import { type Cf, findCf } from './cf.js'
import { type LiveWorker, liveVersion, liveWorker } from './live-worker.js'
import { migrateDatabase } from './migrations.js'
import { missingClassTransitions } from './object-classes.js'
import { connectResources } from './resources.js'
import { checkSecrets } from './secrets.js'
import { terminal } from './terminal.js'

const mode = 'production'
const newCodeIsLive = 'The new code is live.'

interface DeployOptions {
  readonly createResources: boolean
  readonly secretsFile: string | undefined
}

export async function deploy(
  root: string,
  { createResources, secretsFile }: DeployOptions,
): Promise<void> {
  const cli = findCf(root)

  terminal.write('Building the production Worker.')
  const output = await buildOutput(root, mode)

  terminal.write('Checking the deployment.')
  const workerOverride = process.env.CLOUDFLARE_CI_OVERRIDE_WORKER_NAME

  // cf can override the artifact's Worker name in CI.
  if (workerOverride && workerOverride !== output.worker.name) {
    throw new Error(
      `CLOUDFLARE_CI_OVERRIDE_WORKER_NAME selects ${workerOverride}, but the build targets ${output.worker.name}. Set both to the same Worker before deploying.`,
    )
  }

  const account = await selectAccount(cli, output.account)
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

  await output.targetAccount(account)

  terminal.write('Looking up the Cloudflare resources.')
  await connectResources({ cf, output, live, createResources })

  const migrated =
    applicationPackages(root).has(databasePackage) &&
    (await migrateDatabase({ cf, root, output, live }))

  terminal.write('Publishing the Worker.')

  await publish({
    cf,
    name: output.worker.name,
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
  readonly before: string | undefined
  readonly migrated: boolean
  readonly secretsFile: string | undefined
}

async function publish({
  cf,
  name,
  before,
  migrated,
  secretsFile,
}: PublishOptions): Promise<void> {
  const notes = migrated ? ['Applied migrations stay applied.'] : []

  try {
    await cf.inherit('deploy', [
      '--prebuilt',
      '--no-provision',
      ...(secretsFile === undefined ? [] : ['--secrets-file', secretsFile]),
    ])
  } catch (cause) {
    const state = await publicationState(cf, name, before)

    if (!terminal.interactive && state !== newCodeIsLive) {
      notes.push(
        'If Cloudflare wanted a confirmation, run piston deploy once in a terminal.',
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
