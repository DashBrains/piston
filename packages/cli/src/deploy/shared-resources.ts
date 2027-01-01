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
])

type Production = Pick<BuildOutput['worker'], 'name' | 'env' | 'triggers'>

interface DataResource {
  readonly binding: string
  readonly type: string
  readonly identifiers: readonly string[]
}

/** Reads what production declares, without a second build. */
export async function readProduction(
  root: string,
  environment: string,
  { worker }: BuildOutput,
): Promise<Production> {
  const file = path.join(root, cloudflareConfigFile)

  const loaded = existsSync(file)
    ? await loadAndParseConfig(file, {
        mode: productionEnvironment,
        isPreview: false,
      })
    : undefined

  if (loaded?.config.worker === undefined) {
    return { name: worker.name.slice(0, -`-${environment}`.length), env: {} }
  }

  const production = workerSchema.parse(loaded.config.worker)

  if (production.name === worker.name) {
    throw new Error(
      `Production is also named ${worker.name} in ${cloudflareConfigFile}, so this deploy would replace it. Name the Worker without -${environment}. Piston adds it.`,
    )
  }

  return production
}

interface SharedResourcesOptions {
  readonly cf: Cf
  readonly environment: string
  readonly production: Production
  readonly worker: BuildOutput['worker']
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
    ...declaredResources(worker.env).filter(({ type }) => !(type in liveTypes)),
    ...connections.map(({ binding, resource, id }) =>
      dataResource(binding ?? 'A queue trigger', resource.kind, [
        resource.name,
        id,
      ]),
    ),
  ]

  const theirs = [
    ...declaredResources(production.env),
    ...defaultResources(production, connections),
    ...(production.triggers ?? []).map(({ type, name, deadLetterQueue }) =>
      dataResource('a trigger', type, [name, deadLetterQueue]),
    ),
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
      `Remove the name or ID in ${cloudflareConfigFile}, so that Piston creates a resource for ${environment}, or choose another one for this mode: defineConfig(({ mode }) => ({ worker: defineWorker({ … }) })).`,
    ].join('\n'),
  )
}

function declaredResources(
  env: Readonly<Record<string, BuildBinding>>,
): DataResource[] {
  return Object.entries(env)
    .filter(([, { type }]) => dataBindings.has(type))
    .map(([binding, { type, id, name, namespace, streamId }]) =>
      dataResource(binding, type, [
        id,
        name,
        namespace,
        streamId,
        // Cloudflare names a dataset after its binding.
        type === 'analytics-engine-dataset' && !name ? binding : undefined,
      ]),
    )
}

/** The names that production's first deploy would choose. */
function defaultResources(
  { name, env }: Production,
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
