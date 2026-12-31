import {
  existsSync,
  globSync,
  readFileSync,
  realpathSync,
  statSync,
} from 'node:fs'
import path from 'node:path'
import { cloudflare } from '@cloudflare/vite-plugin'
import {
  type DevEnvironment,
  type Plugin,
  createServer,
  normalizePath,
} from 'vite'
import { autoload } from '../autoload/index.js'
import { classesFile } from '../autoload/generated-files.js'
import { pendingMigrations } from '../migrations/pending.js'
import { loadViteOptions } from '../run-in-node.js'
import { workerSettings } from '../worker-settings.js'
import { databaseBinding, defaultDatabase } from './binding.js'

export const seedFile = 'db/seeds.ts'
export const seedEndpoint = '/__piston_seed__'
const seedEntry = '.piston/seed-worker.js'
const virtualSeedEntry = `\0${seedEntry}`

type SeedResponse =
  | { readonly status: 'ok' }
  | {
      readonly status: 'error'
      readonly message: string
      readonly stack?: string | undefined
    }

/** Checks whether the application has a `db/seeds.ts` file. */
export function hasSeedFile(root: string): boolean {
  return (
    statSync(path.join(root, seedFile), { throwIfNoEntry: false })?.isFile() ===
    true
  )
}

/** Runs `db/seeds.ts` against the local database inside the Workers runtime. */
export async function seed(root: string): Promise<void> {
  if (!hasSeedFile(root)) {
    process.stdout.write(`No ${seedFile} file.\n`)

    return
  }

  const pending = await pendingMigrations(root)

  if (pending.length > 0) {
    const noun = pending.length === 1 ? 'migration' : 'migrations'

    throw new Error(
      `${pending.length} pending ${noun}. Run piston db migrate first.`,
    )
  }

  await runSeeds(root)
  process.stdout.write(`Seeded database from ${seedFile}.\n`)
}

interface SeedServer {
  readonly url: string
  readonly resolvedRoot: string
  readonly close: () => Promise<void>
}

/** Starts the ephemeral workerd server that runs `db/seeds.ts` once. */
export async function startSeedServer(root: string): Promise<SeedServer> {
  const { preparedPackages, ...server } = await openSeedServer(root)

  if (!preparedPackages) return server

  // Vite reloads the Worker after it prepares a package, which would interrupt
  // the seeds. A second server finds every package in Vite's cache.
  await server.close()

  return openSeedServer(root)
}

async function openSeedServer(
  root: string,
): Promise<SeedServer & { readonly preparedPackages: boolean }> {
  const resolvedRoot = normalizePath(realpathSync(root))
  const options = await loadViteOptions(root)
  // A cache of its own keeps the seeds from replacing the dev server's packages.
  const cacheDir = path.join(resolvedRoot, 'node_modules/.vite/piston-seeds')
  const cached = readPackageCache(cacheDir)

  const server = await createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    cacheDir,
    ...options,
    server: { host: '127.0.0.1', port: 0, watch: null, ws: false },
    plugins: [
      autoload({ routes: false }),
      seedWorkerPlugin(resolvedRoot),
      cloudflare({
        // Avoid port 9229 conflicts with a running dev server or parallel tests.
        inspectorPort: false,
        remoteBindings: false,
        containers: false,
        config(config) {
          const binding = config.worker.env?.[databaseBinding]

          if (binding && binding.type !== 'd1') {
            throw new Error('The Worker binding DB must be a D1 database.')
          }

          const worker = { ...config.worker }
          delete worker.assets

          return {
            ...config,
            worker: {
              ...workerSettings,
              ...worker,
              entrypoint: seedEntry,
              env: { [databaseBinding]: defaultDatabase, ...worker.env },
            },
          }
        },
      }),
    ],
  })

  try {
    await server.listen()

    for (const environment of Object.values(server.environments)) {
      if (environment.name === 'client') continue

      const loaded = new Set<string>()
      await loadImports(environment, `/${classesFile}`, loaded)
      await loadImports(environment, `/${seedFile}`, loaded)
    }

    const preparedPackages = readPackageCache(cacheDir) !== cached
    const url = server.resolvedUrls?.local[0]

    if (url === undefined) {
      throw new Error('The seed worker did not start.')
    }

    return {
      url,
      resolvedRoot,
      preparedPackages,
      close: () => server.close(),
    }
  } catch (error) {
    await server.close()
    throw error
  }
}

/** Reads which packages Vite has prepared for the Worker. */
function readPackageCache(cacheDir: string): string {
  if (!existsSync(cacheDir)) return ''

  return globSync('deps_*/_metadata.json', { cwd: cacheDir })
    .sort()
    .map((file) => readFileSync(path.join(cacheDir, file), 'utf8'))
    .join('\n')
}

/** Loads a file and its imports. A package loads once Vite has prepared it. */
async function loadImports(
  environment: DevEnvironment,
  url: string,
  loaded: Set<string>,
): Promise<void> {
  if (loaded.has(url)) return

  loaded.add(url)
  await environment.warmupRequest(url)

  const file = await environment.moduleGraph.getModuleByUrl(url)
  const imports = [...(file?.importedModules ?? [])]

  await Promise.all(
    imports.map((imported) => loadImports(environment, imported.url, loaded)),
  )
}

/** Executes `db/seeds.ts` in workerd without checking for migrations. */
export async function runSeeds(root: string): Promise<void> {
  const { url, resolvedRoot, close } = await startSeedServer(root)

  try {
    const response = await fetch(new URL(seedEndpoint, url), {
      method: 'POST',
    })

    if (!response.ok) {
      const text = await response.text()
      throw new Error(formatSeedError(text, undefined, resolvedRoot))
    }

    const result = (await response.json()) as SeedResponse

    if (result.status === 'error') {
      throw new Error(
        formatSeedError(result.message, result.stack, resolvedRoot),
      )
    }
  } finally {
    await close()
  }
}

function seedWorkerPlugin(resolvedRoot: string): Plugin {
  const entryPath = `${resolvedRoot}/${seedEntry}`

  return {
    name: 'piston:seed-worker',
    resolveId(id) {
      if (id === seedEntry || normalizePath(id) === entryPath) {
        return virtualSeedEntry
      }
    },
    load(id) {
      if (id !== virtualSeedEntry) return

      return renderSeedWorker(`/${seedFile}`)
    },
  }
}

/**
 * Runs `db/seeds.ts` once on `POST /__piston_seed__` and captures source-mapped
 * stacks via `Error.prepareStackTrace` before Vite's module runner throws across
 * the Durable Object RPC boundary, which otherwise strips stack frames.
 */
function renderSeedWorker(seedPath: string): string {
  return [
    `import ${JSON.stringify(`/${classesFile}`)}`,
    'let ran = false',
    'export default {',
    '  async fetch(request) {',
    '    const { pathname } = new URL(request.url)',
    `    if (pathname !== ${JSON.stringify(seedEndpoint)}) {`,
    "      return new Response('Not found.', { status: 404 })",
    '    }',
    "    if (request.method !== 'POST') {",
    "      return new Response('Method not allowed.', {",
    '        status: 405,',
    "        headers: { Allow: 'POST' },",
    '      })',
    '    }',
    '    if (ran) {',
    "      return new Response('Seeds already ran.', { status: 409 })",
    '    }',
    '    ran = true',
    '    const captured = []',
    '    const previous = Error.prepareStackTrace',
    '    Error.prepareStackTrace = (error, sites) => {',
    '      const formatted = previous ? previous(error, sites) : String(error)',
    '      captured.push({',
    '        error,',
    '        name: error?.name,',
    '        message: error?.message,',
    '        stack: formatted,',
    '      })',
    '      return formatted',
    '    }',
    '    try {',
    `      await import(${JSON.stringify(seedPath)})`,
    "      return Response.json({ status: 'ok' })",
    '    } catch (error) {',
    '      const message = error instanceof Error ? error.message : String(error)',
    '      const name = error instanceof Error ? error.name : undefined',
    '      const match =',
    '        captured.findLast(',
    '          (entry) =>',
    '            entry.error !== error &&',
    '            entry.name === name &&',
    '            entry.message === message,',
    '        ) ??',
    '        captured.findLast(',
    '          (entry) => entry.error !== error && entry.message === message,',
    '        )',
    '      const stack =',
    '        match?.stack ?? (error instanceof Error ? error.stack : undefined)',
    "      return Response.json({ status: 'error', message, stack })",
    '    } finally {',
    '      Error.prepareStackTrace = previous',
    '    }',
    '  },',
    '}',
    '',
  ].join('\n')
}

function formatSeedError(
  rawMessage: string,
  stack: string | undefined,
  root: string,
): string {
  const message = rawMessage.replaceAll(`${root}/`, '').trim()
  const location = findLocation(stack, root) ?? findLocation(rawMessage, root)

  if (location === undefined || message.includes(location)) return message

  return `${location}: ${message}`
}

/** Finds the first line that belongs to the application. */
function findLocation(
  text: string | undefined,
  root: string,
): string | undefined {
  const [, location] =
    /<app>\/(?!node_modules\/|\.piston\/)([^\s():?]+:\d+)/.exec(
      text?.replaceAll(`${root}/`, '<app>/') ?? '',
    ) ?? []

  return location
}
