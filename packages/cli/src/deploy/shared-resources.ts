import { existsSync } from 'node:fs'
import path from 'node:path'
import { loadAndParseConfig } from '@cloudflare/config'
import { cloudflareConfigFile } from '../worker-settings.js'
import {
  type BuildBinding,
  type BuildOutput,
  workerSchema,
} from './build-output.js'
import { type Cf } from './cf.js'
import { productionEnvironment } from './environment.js'
import { liveBindings } from './live-worker.js'
import { resourceKinds } from './resource-api.js'
import {
  type Connection,
  defaultResourceName,
  liveIdentifier,
  liveTypes,
} from './resource-plan.js'

/** Environments may share settings, flags and networks, but not data. */
const dataBindings = new Set([
  ...resourceKinds,
  'hyperdrive',
  'vectorize',
  'agent-memory',
  'ai-search',
  'ai-search-namespace',
  'analytics-engine-dataset',
  'artifacts',
  'k2',
  'pipeline',
  'durable-object',
  'workflow',
])

type WorkerOutput = BuildOutput['worker']

interface Production {
  readonly worker: WorkerOutput
  readonly account: string | undefined
}

interface DataResource {
  readonly binding: string
  readonly type: string
  readonly identifiers: readonly string[]
}

/**
 * Reads what production declares, without a second build. Call it before the
 * build, which copies the environment's `.env` files into `process.env`.
 */
export async function readProduction(
  root: string,
): Promise<Production | undefined> {
  const file = path.join(root, cloudflareConfigFile)

  if (!existsSync(file)) return undefined

  const { config } = await loadAndParseConfig(file, {
    mode: productionEnvironment,
    isPreview: false,
  })

  return config.worker === undefined
    ? undefined
    : {
        worker: workerSchema.parse(config.worker),
        account: config.accountId,
      }
}

/** An environment in an account of its own can use the names of production. */
export function productionInAccount(
  production: Production | undefined,
  account: string,
): WorkerOutput | undefined {
  // The variable selects the account of every deploy, whatever the config says.
  const other =
    !process.env.CLOUDFLARE_ACCOUNT_ID &&
    production?.account !== undefined &&
    production.account !== account

  return other ? undefined : production?.worker
}

interface SharedResourcesOptions {
  readonly cf: Cf
  readonly environment: string
  readonly production: WorkerOutput
  readonly worker: WorkerOutput
  readonly connections: readonly Connection[]
}

export async function requireSeparateResources({
  cf,
  environment,
  production,
  worker,
  connections,
}: SharedResourcesOptions): Promise<void> {
  const own = [
    ...declaredResources(worker).filter(({ type }) => !(type in liveTypes)),
    ...connections.map(({ binding, resource, id }) =>
      dataResource(binding ?? 'A queue trigger', resource.kind, [
        resource.name,
        id,
      ]),
    ),
  ]

  const theirs = [
    ...declaredResources(production),
    ...defaultResources(production, connections),
    ...(await liveResources(cf, production.name)),
  ]

  const shared = new Set([
    ...own.flatMap(({ binding, type, identifiers }) => {
      const match = identifiers.find((value) =>
        theirs.some(
          (other) => other.type === type && other.identifiers.includes(value),
        ),
      )

      return match === undefined ? [] : [`  ${binding} (${type} ${match})`]
    }),
    // Durable Objects, workflows and service bindings name a Worker.
    ...Object.entries(worker.env)
      .filter(([, binding]) => binding.worker === production.name)
      .map(([name, { type }]) => `  ${name} (${type} of ${production.name})`),
  ])

  if (shared.size === 0) return

  throw new Error(
    [
      `Deployment stopped because ${environment} would share these with production:`,
      ...shared,
      `Choose others for ${environment} in ${cloudflareConfigFile}: defineConfig(({ mode }) => ({ worker: defineWorker({ … }) })).`,
      'Piston creates a D1 database, R2 bucket, KV namespace or queue that has no name or ID there.',
    ].join('\n'),
  )
}

function declaredResources({
  env,
  exports = {},
  triggers = [],
  domains = [],
}: WorkerOutput): DataResource[] {
  return [
    ...Object.entries(env)
      .filter(([, { type }]) => dataBindings.has(type))
      .map(([binding, entry]) =>
        dataResource(binding, entry.type, bindingIdentifiers(binding, entry)),
      ),
    ...Object.entries(exports)
      .filter(([, { type }]) => type === 'workflow')
      .map(([binding, { type, name }]) => dataResource(binding, type, [name])),
    ...triggers.map(({ type, name, deadLetterQueue, pattern }) =>
      dataResource('A trigger', type, [name, deadLetterQueue, pattern]),
    ),
    // cf moves a domain to the Worker that deploys it, without asking in CI.
    ...domains.map((domain) =>
      dataResource('A domain', 'domain', [
        typeof domain === 'string' ? domain : domain.hostname,
      ]),
    ),
  ]
}

function bindingIdentifiers(
  binding: string,
  { type, id, name, namespace, streamId, worker, exportName }: BuildBinding,
): (string | undefined)[] {
  // Cloudflare names a dataset after its binding.
  if (type === 'analytics-engine-dataset') return [name || binding]
  if (worker !== undefined) return [`${worker}/${exportName}`]

  return [id, name, namespace, streamId]
}

/** The names that production's first deploy would choose. */
function defaultResources(
  { name, env }: WorkerOutput,
  connections: readonly Connection[],
): DataResource[] {
  return connections.flatMap(({ binding, resource: { kind } }) =>
    binding === undefined || env[binding]?.id || env[binding]?.name
      ? []
      : [dataResource(binding, kind, [defaultResourceName(name, binding)])],
  )
}

async function liveResources(cf: Cf, worker: string): Promise<DataResource[]> {
  const bindings = await liveBindings(cf, worker)

  return resourceKinds.flatMap((kind) =>
    bindings
      .filter(({ type }) => type === liveTypes[kind])
      .map((binding) =>
        dataResource(binding.name, kind, [liveIdentifier(kind, binding)]),
      ),
  )
}

function dataResource(
  binding: string,
  type: string,
  identifiers: readonly (string | undefined)[],
): DataResource {
  return {
    binding,
    type,
    identifiers: identifiers.filter((value) => value !== undefined),
  }
}
