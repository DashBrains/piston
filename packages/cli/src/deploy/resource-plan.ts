import { cloudflareConfigFile } from '../worker-settings.js'
import { type BuildBinding, type BuildOutput } from './build-output.js'
import { type Cf } from './cf.js'
import { type LiveBinding, type LiveWorker } from './live-worker.js'
import {
  type Resource,
  type ResourceKind,
  databaseJurisdiction,
  findResource,
  resourceKinds,
} from './resource-api.js'

const maxName = 63

export const liveTypes = {
  d1: 'd1',
  r2: 'r2_bucket',
  kv: 'kv_namespace',
  queue: 'queue',
}

export interface Connection {
  /** A queue that only a trigger names has no binding. */
  readonly binding?: string | undefined
  readonly resource: Resource
  readonly key: string
  readonly id?: string | undefined
  readonly needsConsent?: boolean | undefined
}

/** Finds the resource of each binding, without creating or asking. */
export async function planConnections(
  cf: Cf,
  { worker, defaultQueues }: BuildOutput,
  live: LiveWorker | undefined,
): Promise<Connection[]> {
  const connections: Connection[] = []
  const lookedUp = new Map<string, string | undefined>()
  const claimed = new Map<string, { binding: string; declared: boolean }>()

  for (const kind of resourceKinds) {
    for (const [binding, entry] of Object.entries(worker.env)) {
      if (entry.type !== kind) continue

      const declared = Boolean(entry.name) && !defaultQueues.has(binding)

      const name = entry.name || defaultResourceName(worker.name, binding)

      if ((kind === 'r2' || kind === 'queue') && name.length > maxName) {
        throw new Error(
          `The ${kind === 'r2' ? 'bucket' : 'queue'} name ${name} has ${name.length} characters. Cloudflare allows ${maxName}. Set a shorter name for ${binding} in ${cloudflareConfigFile}.`,
        )
      }

      const resource = { kind, name, jurisdiction: entry.jurisdiction }
      const key = JSON.stringify([kind, name, entry.jurisdiction])
      const target = { binding, resource, key }
      const id = kind === 'd1' || kind === 'kv' ? entry.id : undefined

      if (id) {
        connections.push({ ...target, id })
        continue
      }

      const other = claimed.get(key)

      if (other !== undefined && !(declared && other.declared)) {
        throw new Error(
          `The bindings ${other.binding} and ${binding} would share the ${kind === 'kv' ? 'namespace' : 'name'} ${name}. Set ${kind === 'kv' ? 'an id' : 'a name'} for both in ${cloudflareConfigFile}.`,
        )
      }

      claimed.set(key, { binding, declared })

      if (!declared) {
        const inherited = liveResource(kind, binding, entry, live)

        // The job consumer is built with its queue names, so a name in the
        // build wins over the live one.
        if (
          inherited !== undefined &&
          (!entry.name || entry.name === inherited)
        ) {
          await requireJurisdiction(cf, { kind, id: inherited, binding, entry })
          connections.push({ ...target, id: inherited })
          continue
        }
      }

      if (!lookedUp.has(key))
        lookedUp.set(key, await findResource(cf, resource))

      const match = lookedUp.get(key)

      if (match !== undefined) {
        await requireJurisdiction(cf, { kind, id: match, binding, entry })
      }

      connections.push({
        ...target,
        id: match,
        needsConsent: match !== undefined && !declared,
      })
    }
  }

  for (const name of triggerQueues(worker)) {
    const resource = { kind: 'queue', name, jurisdiction: undefined } as const
    const key = JSON.stringify(['queue', name, undefined])

    if (connections.some((connection) => connection.key === key)) continue

    connections.push({ resource, key, id: await findResource(cf, resource) })
  }

  return connections
}

export function defaultResourceName(worker: string, binding: string): string {
  return `${worker}-${binding}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-$/, '')
}

/** cf refuses a trigger whose queue does not exist, after the migrations. */
function triggerQueues({ triggers = [] }: BuildOutput['worker']): Set<string> {
  const names = triggers
    .filter(({ type }) => type === 'queue')
    .flatMap(({ name, deadLetterQueue }) => [name, deadLetterQueue])

  return new Set(names.filter((name) => name !== undefined))
}

/** D1 names are unique in an account, so another jurisdiction is a conflict. */
async function requireJurisdiction(
  cf: Cf,
  {
    kind,
    id,
    binding,
    entry,
  }: {
    readonly kind: ResourceKind
    readonly id: string
    readonly binding: string
    readonly entry: BuildBinding
  },
): Promise<void> {
  if (kind !== 'd1' || !entry.jurisdiction) return
  if ((await databaseJurisdiction(cf, id)) === entry.jurisdiction) return

  throw new Error(
    `The D1 database of ${binding} exists outside the jurisdiction ${entry.jurisdiction}. D1 sets a jurisdiction only when it creates a database. Remove the jurisdiction, or declare the name of another database for ${binding} in ${cloudflareConfigFile}.`,
  )
}

function liveResource(
  kind: ResourceKind,
  name: string,
  entry: BuildBinding,
  live: LiveWorker | undefined,
): string | undefined {
  const binding = live?.bindings.find(
    (binding) => binding.name === name && binding.type === liveTypes[kind],
  )

  if (binding === undefined) return undefined

  const sameJurisdiction =
    (entry.jurisdiction ?? 'default') === (binding.jurisdiction ?? 'default')

  return kind === 'r2' && !sameJurisdiction
    ? undefined
    : liveIdentifier(kind, binding)
}

/** The value that selects the resource in the build, an ID or a name. */
export function liveIdentifier(
  kind: ResourceKind,
  binding: LiveBinding,
): string | undefined {
  switch (kind) {
    case 'd1':
      return binding.database_id || binding.id || undefined
    case 'r2':
      return binding.bucket_name || undefined
    case 'kv':
      return binding.namespace_id || undefined
    case 'queue':
      return binding.queue_name || undefined
  }
}
