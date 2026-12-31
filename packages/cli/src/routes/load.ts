import { type RouteEntry } from '@pistonjs/core/routing'
import { type Hono } from 'hono'
import { explainLoadError, runInNode } from '../run-in-node.js'

/** Runs `config/routes.ts` in Node.js and returns its drawn routes. */
export function loadRoutes(root: string): Promise<readonly RouteEntry[]> {
  return runInNode(root, { routes: true }, async (server) => {
    let routesModule: { default?: unknown }

    try {
      routesModule = await server.ssrLoadModule('/config/routes.ts', {
        fixStacktrace: true,
      })
    } catch (cause) {
      throw new Error(explainLoadError(cause, server.config.root), { cause })
    }

    const routing = (await server.ssrLoadModule('@pistonjs/core/routing')) as {
      routesOf: (app: Hono) => readonly RouteEntry[] | undefined
    }

    const entries =
      routesModule.default !== null && typeof routesModule.default === 'object'
        ? routing.routesOf(routesModule.default as Hono)
        : undefined

    if (entries === undefined) {
      throw new Error(
        'config/routes.ts must export the result of routes((r) => { ... }).',
      )
    }

    return entries
  })
}
