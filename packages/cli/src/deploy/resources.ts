import { cloudflareConfigFile } from '../worker-settings.js'
import { type BuildBinding, type BuildOutput } from './build-output.js'
import { type Cf } from './cf.js'
import { type LiveWorker } from './live-worker.js'
import {
  type Resource,
  type ResourceKind,
  createResource,
  databaseJurisdiction,
  findResource,
  resourceKinds,
} from './resource-api.js'
import { terminal } from './terminal.js'

const maxBucketName = 63

const labels = {
  d1: 'D1 database',
  r2: 'R2 bucket',
  kv: 'KV namespace',
  queue: 'queue',
}

const liveTypes = {
  d1: 'd1',
  r2: 'r2_bucket',
  kv: 'kv_namespace',
  queue: 'queue',
}

interface Connection {
  /** A queue that only a trigger names has no binding. */
  readonly binding?: string | undefined
  readonly resource: Resource
  readonly key: string
  readonly id?: string | undefined
  readonly needsConsent?: boolean | undefined
}

interface ResourceOptions {
  readonly cf: Cf
  readonly output: BuildOutput
  readonly live: LiveWorker | undefined
  readonly createResources: boolean
}

export async function connectResources({
  cf,
  output,
  live,
  createResources,
}: ResourceOptions): Promise<void> {
  const connections = await planConnections(cf, output, live)

  await confirmExisting(connections)

  const missing = new Map(
    connections
      .filter(({ id }) => id === undefined)
      .map(({ key, resource }) => [key, resource]),
  )

  if (missing.size > 0) {
    const list = [...missing.values()]
      .map((resource) => `  ${describe(resource)}`)
      .join('\n')

    const heading = `Cloudflare resources to create:\n${list}`

    if (!createResources && !terminal.interactive) {
      throw new Error(
        `${heading}\nPass --create-resources to create these resources.`,
      )
    }

    terminal.write(heading)

    if (!createResources && !(await yes('Create these resources? [y/N] '))) {
      throw new Error('Deployment cancelled. No resources were created.')
    }
  }

  const created = await createMissing(cf, missing)

  for (const { binding, resource, key, id } of connections) {
    if (binding === undefined) continue

    const value = id ?? created.get(key)
    const entry = output.worker.env[binding]

    if (entry === undefined || value === undefined) {
      throw new Error(`Could not resolve the resource for ${binding}.`)
    }

    if (resource.kind === 'd1' || resource.kind === 'kv') entry.id = value
    else entry.name = value
  }

  if (connections.length > 0) await output.writeWorker()
}

async function planConnections(
  cf: Cf,
  { worker, defaultQueues }: BuildOutput,
  live: LiveWorker | undefined,
): Promise<Connection[]> {
  const connections: Connection[] = []
  const lookedUp = new Map<string, string | undefined>()

  for (const kind of resourceKinds) {
    for (const [binding, entry] of Object.entries(worker.env)) {
      if (entry.type !== kind) continue

      const declared = Boolean(entry.name) && !defaultQueues.has(binding)

      const name =
        entry.name ||
        `${worker.name}-${binding}`.toLowerCase().replace(/[^a-z0-9-]+/g, '-')

      if (kind === 'r2' && name.length > maxBucketName) {
        throw new Error(
          `The bucket name ${name} has ${name.length} characters. R2 allows ${maxBucketName}. Set a shorter name for ${binding} in ${cloudflareConfigFile}.`,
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

      if (!declared) {
        const inherited = liveResource(kind, binding, entry, live)

        // The job consumer is built with its queue names, so a name in the
        // build wins over the live one.
        if (
          inherited !== undefined &&
          (!entry.name || entry.name === inherited)
        ) {
          if (kind === 'd1' && entry.jurisdiction) {
            await requireJurisdiction(
              cf,
              inherited,
              binding,
              entry.jurisdiction,
            )
          }

          connections.push({ ...target, id: inherited })
          continue
        }
      }

      if (!lookedUp.has(key))
        lookedUp.set(key, await findResource(cf, resource))

      const match = lookedUp.get(key)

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

/** cf refuses a trigger whose queue does not exist, after the migrations. */
function triggerQueues({ triggers = [] }: BuildOutput['worker']): Set<string> {
  const names = triggers
    .filter(({ type }) => type === 'queue')
    .flatMap(({ name, deadLetterQueue }) => [name, deadLetterQueue])

  return new Set(names.filter((name) => name !== undefined))
}

async function requireJurisdiction(
  cf: Cf,
  database: string,
  binding: string,
  jurisdiction: string,
): Promise<void> {
  if ((await databaseJurisdiction(cf, database)) === jurisdiction) return

  throw new Error(
    `The live D1 database of ${binding} is not in the jurisdiction ${jurisdiction}. D1 sets a jurisdiction only when it creates a database. Remove the jurisdiction, or declare the name of another database for ${binding} in ${cloudflareConfigFile}.`,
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
  if (kind === 'd1') return binding.database_id || binding.id || undefined
  if (kind === 'kv') return binding.namespace_id || undefined
  if (kind === 'queue') return binding.queue_name || undefined

  return (entry.jurisdiction ?? 'default') ===
    (binding.jurisdiction ?? 'default')
    ? binding.bucket_name || undefined
    : undefined
}

async function createMissing(
  cf: Cf,
  missing: ReadonlyMap<string, Resource>,
): Promise<ReadonlyMap<string, string>> {
  const created = new Map<string, string>()
  const names: string[] = []

  for (const [key, resource] of missing) {
    try {
      created.set(key, await createResource(cf, resource))
      names.push(describe(resource))
    } catch (cause) {
      if (names.length === 0 || !(cause instanceof Error)) throw cause

      throw new Error(
        `${cause.message}\nCreated before this failure: ${names.join(', ')}. Run the next deploy in a terminal, where it asks whether to use them.`,
        { cause },
      )
    }
  }

  return created
}

/** A resource with the name Piston chose can belong to another project. */
async function confirmExisting(
  connections: readonly Connection[],
): Promise<void> {
  const existing = connections.filter(({ needsConsent }) => needsConsent)

  if (existing.length === 0) return

  const list = existing
    .map(({ binding, resource }) => `  ${describe(resource)} for ${binding}`)
    .join('\n')

  const heading = `These resources already exist on the account, and this Worker does not use them yet:\n${list}`

  if (!terminal.interactive) {
    const settings = existing
      .map(
        ({ binding, resource }) =>
          `${binding} (${resource.kind === 'kv' ? 'id' : 'name'})`,
      )
      .join(', ')

    throw new Error(
      `${heading}\nIf they belong to this application, run piston deploy once in a terminal and confirm, or set these bindings in ${cloudflareConfigFile}: ${settings}.`,
    )
  }

  terminal.write(heading)

  if (!(await yes('Use them for this application? [y/N] '))) {
    throw new Error('Deployment cancelled. No resources were created.')
  }
}

function describe({ kind, name }: Resource): string {
  return `${labels[kind]} ${name}`
}

async function yes(message: string): Promise<boolean> {
  return /^y(?:es)?$/i.test(await terminal.ask(message))
}
