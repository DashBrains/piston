import { existsSync, globSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { cloudflare } from '@cloudflare/vite-plugin'
import {
  type DevEnvironment,
  type Plugin,
  createLogger,
  createServer,
  normalizePath,
} from 'vite'
import { autoload } from './autoload/index.js'
import {
  applicationPackages,
  objectsPackage,
  storagePackage,
} from './application-packages.js'
import { findAppClasses } from './autoload/app-classes.js'
import { classesFile, objectsFile } from './autoload/generated-files.js'
import { findObjectClasses } from './autoload/objects.js'
import { withDatabase } from './database/binding.js'
import {
  type DeployedSeedConfig,
  deployedSeedBindings,
  deployedSeedConfig,
} from './database/deployed-seed-config.js'
import { loadViteOptions } from './run-in-node.js'
import { withStorage } from './storage/binding.js'
import { withObjects } from './vite/object-exports.js'
import { workerSettings } from './worker-settings.js'

export const recordedJobsModule = 'virtual:piston-recorded-jobs'
const virtualRecordedJobs = '\0piston-recorded-jobs.ts'

export interface LocalWorker {
  readonly url: string
  readonly resolvedRoot: string
  readonly close: () => Promise<void>
}

export interface LocalWorkerOptions {
  readonly entry: string
  readonly cacheName: string
  readonly render: (loadRoutes: string) => string
  readonly warmup?: readonly string[]
  readonly deployedSeed?: DeployedSeedConfig
}

/** Starts an ephemeral workerd server against the application's local state. */
export async function startLocalWorker(
  root: string,
  options: LocalWorkerOptions,
): Promise<LocalWorker> {
  const { preparedPackages, ...server } = await openLocalWorker(root, options)

  if (!preparedPackages) return server

  // Vite reloads the Worker after it prepares a package, which would interrupt
  // the run. A second server finds every package in Vite's cache.
  await server.close()

  return openLocalWorker(root, options)
}

function writeError(message: string): void {
  process.stderr.write(`${message}\n`)
}

async function openLocalWorker(
  root: string,
  options: LocalWorkerOptions,
): Promise<LocalWorker & { readonly preparedPackages: boolean }> {
  const resolvedRoot = normalizePath(realpathSync(root))
  const deployed = options.deployedSeed
  const viteOptions = await loadViteOptions(root, deployed?.environment)
  const packages = applicationPackages(resolvedRoot)
  const storage = packages.has(storagePackage)

  const objects =
    deployed === undefined
      ? findObjectClasses(resolvedRoot, findAppClasses(resolvedRoot), packages)
      : new Map<string, string>()

  // Seeds and retried jobs can use public file URLs without serving HTTP routes.
  const routes = '/config/routes.ts'

  const hasRoutes =
    deployed === undefined && storage && existsSync(`${resolvedRoot}${routes}`)

  const loadRoutes = hasRoutes ? `await import(${JSON.stringify(routes)})` : ''

  const imports = [
    ...(deployed === undefined && packages.has(objectsPackage)
      ? [`export * from ${JSON.stringify(`/${objectsFile}`)}`]
      : []),
  ]

  let refused: Record<string, string> = {}
  let ready = false
  const render = () => [...imports, options.render(loadRoutes)].join('\n')

  // A cache of its own keeps CLI runs from replacing the dev server's packages.
  const cacheDir = path.join(
    resolvedRoot,
    'node_modules/.vite',
    options.cacheName,
  )

  const cached = readPackageCache(cacheDir)

  const server = await createServer({
    root,
    configFile: false,
    cacheDir,
    ...viteOptions,
    ...(deployed !== undefined && { mode: deployed.environment }),
    // Output of the application arrives through Vite's logger.
    customLogger: {
      ...createLogger('silent'),
      // Vite reports its own work before the application's code starts.
      info(message) {
        if (ready) process.stdout.write(`${message}\n`)
      },
      warn: writeError,
      warnOnce: writeError,
      error: writeError,
    },
    server: { host: '127.0.0.1', port: 0, watch: null, ws: false },
    plugins: [
      ...(deployed === undefined ? [] : [deployedSeedBindings(() => refused)]),
      autoload({ routes: false }),
      localWorkerPlugin(resolvedRoot, options.entry, render),
      cloudflare({
        types: { generate: false },
        // Avoid port 9229 conflicts with a running dev server or parallel tests.
        inspectorPort: false,
        remoteBindings: deployed?.remoteBindings ?? false,
        ...(deployed !== undefined && { persistState: false }),
        containers: false,
        config(config) {
          const worker = { ...config.worker }
          delete worker.assets

          if (deployed !== undefined) {
            const seed = deployedSeedConfig(
              config,
              {
                ...workerSettings,
                ...worker,
                entrypoint: options.entry,
              },
              deployed,
              packages,
            )

            refused = seed.refused

            return seed.config
          }

          return {
            ...config,
            worker: {
              ...workerSettings,
              ...worker,
              entrypoint: options.entry,
              env: storage
                ? withStorage(withDatabase(worker.env))
                : withDatabase(worker.env),
              ...(objects.size > 0 && {
                exports: withObjects(worker.exports, objects),
              }),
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
      await loadImports(environment, `/${options.entry}`, loaded)

      if (hasRoutes) await loadImports(environment, routes, loaded)

      for (const target of options.warmup ?? []) {
        await loadImports(environment, target, loaded)
      }
    }

    const preparedPackages = readPackageCache(cacheDir) !== cached
    const url = server.resolvedUrls?.local[0]

    if (url === undefined) {
      throw new Error('The local worker did not start.')
    }

    ready = true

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

/**
 * Source snippet for virtual workers that captures source-mapped stacks via
 * `Error.prepareStackTrace` before Vite's module runner throws across the
 * Durable Object RPC boundary, which otherwise strips stack frames.
 */
export function renderCaptureError(loadRoutes: string): string {
  return [
    'async function captureError(task) {',
    '  const captured = []',
    '  const previous = Error.prepareStackTrace',
    '  const previousLimit = Error.stackTraceLimit',
    '  Error.stackTraceLimit = Math.max(previousLimit, 50)',
    '  Error.prepareStackTrace = (error, sites) => {',
    '    const formatted = previous ? previous(error, sites) : String(error)',
    '    captured.push({',
    '      error,',
    '      name: error?.name,',
    '      message: error?.message,',
    '      stack: formatted,',
    '    })',
    '    return formatted',
    '  }',
    '  try {',
    ...(loadRoutes === '' ? [] : [`    ${loadRoutes}`]),
    '    await task()',
    "    return { status: 'ok' }",
    '  } catch (error) {',
    '    const message =',
    '      error instanceof Error',
    '        ? error.message',
    "        : typeof error === 'string' ? error : 'Something that is not an Error was thrown.'",
    '    const name = error instanceof Error ? error.name : undefined',
    '    const match =',
    '      captured.findLast(',
    '        (entry) =>',
    '          entry.error !== error &&',
    '          entry.name === name &&',
    '          entry.message === message,',
    '      ) ??',
    '      captured.findLast(',
    '        (entry) => entry.error !== error && entry.message === message,',
    '      )',
    '    const stack =',
    '      match?.stack ?? (error instanceof Error ? error.stack : undefined)',
    "    return { status: 'error', message, stack }",
    '  } finally {',
    '    Error.prepareStackTrace = previous',
    '    Error.stackTraceLimit = previousLimit',
    '  }',
    '}',
  ].join('\n')
}

export function formatWorkerError(
  rawMessage: string,
  stack: string | undefined,
  root: string,
): string {
  const message = rawMessage.replaceAll(`${root}/`, '').trim()
  const location = findLocation(stack, root) ?? findLocation(rawMessage, root)

  if (location === undefined || message.includes(location)) return message

  return `${location}: ${message}`
}

function localWorkerPlugin(
  resolvedRoot: string,
  entry: string,
  render: () => string,
): Plugin {
  const entryPath = `${resolvedRoot}/${entry}`
  const virtualEntry = `\0${entry}`

  return {
    name: 'piston:local-worker',
    resolveId(id) {
      if (id === recordedJobsModule) return virtualRecordedJobs

      if (
        id === entry ||
        id === `/${entry}` ||
        normalizePath(id) === entryPath
      ) {
        return virtualEntry
      }
    },
    load(id) {
      if (id === virtualEntry) return render()
      if (id === virtualRecordedJobs) return readRecordedJobsSource()
    },
  }
}

function readRecordedJobsSource(): string {
  const compiled = fileURLToPath(new URL('./testing/jobs.js', import.meta.url))
  const source = fileURLToPath(new URL('./testing/jobs.ts', import.meta.url))

  return readFileSync(existsSync(compiled) ? compiled : source, 'utf8')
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
  if (loaded.has(url) || url.startsWith('\0')) return

  loaded.add(url)
  await environment.warmupRequest(url)

  const file = await environment.moduleGraph.getModuleByUrl(url)
  const imports = [...(file?.importedModules ?? [])]

  await Promise.all(
    imports.map((imported) => loadImports(environment, imported.url, loaded)),
  )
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
