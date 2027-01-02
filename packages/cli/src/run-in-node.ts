import { builtinModules, registerHooks } from 'node:module'
import {
  type UserConfig,
  type ViteDevServer,
  createServer,
  loadConfigFromFile,
} from 'vite'
import {
  corePackage,
  databasePackage,
  objectsPackage,
} from './application-packages.js'
import { type StagedClass, autoload } from './autoload/index.js'
import { classesFile, loadedClassesFile } from './autoload/generated-files.js'

export interface NodeRunOptions {
  readonly routes: boolean
  readonly staged?: readonly StagedClass[] | undefined
  readonly write?: boolean | undefined
}

/** Reads what loading code needs from `vite.config.ts`, without its plugins. */
export async function loadViteOptions(
  root: string,
  mode = 'development',
): Promise<Pick<UserConfig, 'resolve' | 'envDir'>> {
  const loaded = await loadConfigFromFile(
    { command: 'serve', mode },
    undefined,
    root,
    'silent',
  )

  const { resolve, envDir } = loaded?.config ?? {}

  return {
    ...(resolve !== undefined && { resolve }),
    ...(envDir !== undefined && { envDir }),
  }
}

/**
 * Runs application code in Node.js through Vite's SSR loader with stubs for
 * the `cloudflare:*` modules that exist only inside a Worker.
 */
export async function runInNode<T>(
  root: string,
  { routes, staged, write }: NodeRunOptions,
  task: (server: ViteDevServer) => Promise<T>,
): Promise<T> {
  const { resolve } = await loadViteOptions(root)

  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (!specifier.startsWith('cloudflare:')) {
        return nextResolve(specifier, context)
      }

      const source = [
        `const unavailable = () => { throw new Error(${JSON.stringify(`${specifier} needs a running Worker.`)}) }`,
        stubs[specifier] ?? '',
      ].join('\n')

      return {
        shortCircuit: true,
        url: `data:text/javascript,${encodeURIComponent(source)}`,
      }
    },
  })

  try {
    const server = await createServer({
      root,
      configFile: false,
      logLevel: 'silent',
      ...(resolve !== undefined && { resolve }),
      optimizeDeps: { noDiscovery: true },
      server: { middlewareMode: true, watch: null, ws: false },
      environments: {
        ssr: {
          resolve: {
            builtins: [...builtinModules, /^node:/, /^cloudflare:/],
            // Node.js would load a second copy whose classes and maps differ.
            noExternal:
              resolve?.noExternal === true
                ? true
                : [corePackage, databasePackage, objectsPackage],
          },
        },
      },
      plugins: [autoload({ routes, staged, write })],
    })

    try {
      return await task(server)
    } finally {
      await server.close()
    }
  } finally {
    hooks.deregister()
  }
}

/** Exports the application's classes once all of them have loaded. */
export async function loadApplicationClasses(
  server: ViteDevServer,
): Promise<Readonly<Record<string, unknown>>> {
  try {
    await server.ssrLoadModule(`/${classesFile}`, { fixStacktrace: true })
  } catch (cause) {
    throw new Error(explainLoadError(cause, server.config.root), { cause })
  }

  return server.ssrLoadModule(`/${loadedClassesFile}`)
}

/** Names the application file that failed, which some messages already do. */
export function explainLoadError(cause: unknown, root: string): string {
  if (!(cause instanceof Error)) return String(cause)

  const { message, stack = '' } = cause

  const file = stack
    .split(`${root}/`)
    .find((text) => text.startsWith('app/') || text.startsWith('config/'))
    ?.split(/[:?]/, 1)[0]

  return file === undefined || message.includes(file)
    ? message
    : `${file}: ${message}`
}

const stubs: Readonly<Record<string, string>> = {
  'cloudflare:workers': `
    export const env = {}, exports = {}
    export class DurableObject {}
    export class RpcStub {}
    export class RpcTarget {}
    export class WorkerEntrypoint {}
    export class WorkflowEntrypoint {}
    export class WorkflowStep {}
    export const cache = {}, tracing = {}
    export const waitUntil = unavailable, withEnv = unavailable
    export const withExports = unavailable, withEnvAndExports = unavailable
  `,
  'cloudflare:durable-objects': 'export function retryable() {}',
  'cloudflare:email': 'export class EmailMessage {}',
  'cloudflare:node': `
    export const httpServerHandler = unavailable, handleAsNodeRequest = unavailable
    export const connectHandler = unavailable, handleAsNodeConnection = unavailable
  `,
  'cloudflare:pipelines': 'export class PipelineTransformationEntrypoint {}',
  'cloudflare:sockets': 'export const connect = unavailable',
  'cloudflare:workflows': 'export class NonRetryableError extends Error {}',
}
