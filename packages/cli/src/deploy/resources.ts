import { cloudflareConfigFile } from '../worker-settings.js'
import { type BuildOutput } from './build-output.js'
import { type Cf } from './cf.js'
import { type LiveWorker } from './live-worker.js'
import { type Resource, createResource } from './resource-api.js'
import { type Connection, planConnections } from './resource-plan.js'
import { terminal } from './terminal.js'

const labels = {
  d1: 'D1 database',
  r2: 'R2 bucket',
  kv: 'KV namespace',
  queue: 'queue',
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
    .map(({ binding, resource, id }) => {
      // The config takes a namespace by its ID, which the developer needs.
      const suffix = resource.kind === 'kv' ? ` (${id})` : ''

      return `  ${describe(resource)}${suffix} for ${binding}`
    })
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
