import { existsSync } from 'node:fs'
import path from 'node:path'
import { cloudflare } from '@cloudflare/vite-plugin'
import { resolveConfig } from 'vite'
import { workerEntry } from '../autoload/index.js'
import { databaseBinding } from '../database/binding.js'
import { loadViteOptions } from '../run-in-node.js'
import { cloudflareConfigFile, workerNameForMode } from '../worker-settings.js'
import { selectAccount } from './account.js'
import { type Cf, findCf } from './cf.js'
import { deployCommand, resolveEnvironment } from './environment.js'
import { type LiveWorker, readLiveWorker } from './live-worker.js'
import { findQueueId } from './resource-api.js'
import { liveIdentifier, liveTypes } from './resource-plan.js'
import {
  productionInAccount,
  readProduction,
  requireOwnName,
} from './shared-resources.js'

export interface DeployedApplication {
  readonly cf: Cf
  readonly environment: string
  readonly account: string
  readonly worker: string
  readonly live: LiveWorker
}

/** Finds the live Worker of an environment, without a build. */
export async function deployedApplication(
  root: string,
  environment: string,
): Promise<DeployedApplication> {
  const mode = resolveEnvironment(environment)
  const cli = findCf(root)
  const declared = await readProduction(root, mode)
  const target = await resolveWorkerTarget(root, mode)
  const account = await selectAccount(cli, target.account)
  requireOwnName(target.name, mode, productionInAccount(declared, account))
  const cf = cli.forAccount(account)
  const live = await readLiveWorker(cf, target.name)

  if (live === undefined) {
    throw new Error(
      `The Worker ${target.name} is not deployed. Run ${deployCommand(mode)} first.`,
    )
  }

  return { cf, environment: mode, account, worker: target.name, live }
}

/** The ID of the live Worker's D1 database, from its DB binding. */
export function liveDatabase({ worker, live }: DeployedApplication): string {
  const binding = live.bindings.find(
    (entry) => entry.name === databaseBinding && entry.type === liveTypes.d1,
  )

  const id = binding === undefined ? undefined : liveIdentifier('d1', binding)

  if (id === undefined) {
    throw new Error(
      `The Worker ${worker} has no D1 database bound as ${databaseBinding}.`,
    )
  }

  return id
}

/** The ID and name of the live Worker's JOBS queue. */
export async function liveJobsQueue({
  cf,
  worker,
  live,
}: DeployedApplication): Promise<{ id: string; name: string }> {
  const binding = live.bindings.find(
    (entry) => entry.name === 'JOBS' && entry.type === liveTypes.queue,
  )

  const name =
    binding === undefined ? undefined : liveIdentifier('queue', binding)

  if (name === undefined) {
    throw new Error(`The Worker ${worker} has no queue bound as JOBS.`)
  }

  const id = await findQueueId(cf, name)

  if (id === undefined) {
    throw new Error(
      `The queue ${name} bound as JOBS on ${worker} was not found on this account.`,
    )
  }

  return { id, name }
}

async function resolveWorkerTarget(
  root: string,
  mode: string,
): Promise<{ name: string; account: string | undefined }> {
  let resolved: { name: string; account: string | undefined } | undefined

  await resolveConfig(
    {
      // The account can come from the environment's .env file.
      ...(await loadViteOptions(root, mode)),
      root,
      mode,
      configFile: false,
      logLevel: 'silent',
      plugins: cloudflare({
        types: { generate: false },
        config(config) {
          resolved = { name: config.worker.name, account: config.accountId }

          return {
            ...config,
            worker: { ...config.worker, entrypoint: workerEntry },
          }
        },
      }),
    },
    'serve',
  )

  if (resolved === undefined) {
    throw new Error('Cloudflare did not resolve a Worker configuration.')
  }

  const configured = existsSync(path.join(root, cloudflareConfigFile))

  return {
    name: workerNameForMode(resolved.name, mode, configured),
    account: resolved.account,
  }
}
