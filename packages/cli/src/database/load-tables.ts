import { registerHooks } from 'node:module'
import { createServer } from 'vite'
import { databasePackage } from '../application-packages.js'
import { autoload } from '../autoload/index.js'
import { classesFile, loadedClassesFile } from '../autoload/generated-files.js'

type Classes = Readonly<Record<string, unknown>>

/**
 * Runs the application's class files in Node.js and returns their tables.
 * The `cloudflare:*` modules exist only in a Worker, so stubs take their place.
 */
export async function loadTables(
  root: string,
): Promise<Record<string, unknown>> {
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
      server: { middlewareMode: true, watch: null, ws: false },
      environments: {
        ssr: {
          resolve: {
            builtins: [/^cloudflare:/],
            // Node.js would load a second copy, whose Model is another class.
            noExternal: [databasePackage],
          },
        },
      },
      plugins: [autoload({ routes: false })],
    })

    try {
      try {
        await server.ssrLoadModule(`/${classesFile}`, { fixStacktrace: true })
      } catch (cause) {
        throw new Error(explain(cause, server.config.root), { cause })
      }

      const classes: Classes = await server.ssrLoadModule(
        `/${loadedClassesFile}`,
      )

      const schema = (await server.ssrLoadModule(
        '@pistonjs/database/schema',
      )) as {
        tablesOf: (classes: Classes) => Record<string, unknown>
      }

      return schema.tablesOf(classes)
    } finally {
      await server.close()
    }
  } finally {
    hooks.deregister()
  }
}

/** Names the class file that failed, which some messages already do. */
function explain(cause: unknown, root: string): string {
  if (!(cause instanceof Error)) return String(cause)

  const { message, stack = '' } = cause

  const file = stack
    .split(`${root}/`)
    .find((text) => text.startsWith('app/'))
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
