import { type Hono } from 'hono'
import {
  type ActionName,
  type Controller,
  type ControllerClass,
} from '../controllers/index.js'

export type RouteMethodName = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export interface ActionRoute {
  readonly method: RouteMethodName
  readonly path: string
  readonly controller: ControllerClass<Controller>
  readonly action: PropertyKey
}

export interface HandlerRoute {
  readonly method: RouteMethodName
  readonly path: string
  readonly handler: string | null
}

export type DrawnRoute = ActionRoute | HandlerRoute

export type RouteEntry =
  | {
      readonly method: RouteMethodName
      readonly path: string
      readonly controller: string
      readonly action: string
    }
  | HandlerRoute

const paths = new WeakMap<
  ControllerClass<Controller>,
  Map<PropertyKey, string>
>()

const appRoutes = new WeakMap<Hono, readonly DrawnRoute[]>()

/** Replaces what an earlier call drew, because a dev server draws again. */
export function rememberPaths(app: Hono, routes: readonly DrawnRoute[]): void {
  appRoutes.set(app, routes)

  const actions = routes.filter(
    (route): route is ActionRoute => 'controller' in route,
  )

  for (const [controller, drawn] of Map.groupBy(
    actions,
    (route) => route.controller,
  )) {
    // The first route of an action wins, and a Map keeps the last one.
    const entries = drawn
      .toReversed()
      .map(({ action, path }) => [action, path] as const)

    paths.set(controller, new Map(entries))
  }
}

/** Returns the routes drawn on a Piston Hono app in matching order. */
export function routesOf(app: Hono): readonly RouteEntry[] | undefined {
  const drawn = appRoutes.get(app)

  if (drawn === undefined) return undefined

  return drawn.map((route) =>
    'controller' in route
      ? {
          method: route.method,
          path: route.path,
          controller: route.controller.name,
          action: String(route.action),
        }
      : route,
  )
}

/** Builds the first registered path to an action using values in path order. */
export function pathTo<C extends Controller>(
  controller: ControllerClass<C>,
  action: ActionName<NoInfer<C>>,
  ...values: readonly (string | number)[]
): string {
  const path = paths.get(controller)?.get(action)
  const name = `${controller.name}.${String(action)}`

  if (path === undefined) {
    throw new Error(`No route for ${name}. Check config/routes.ts.`)
  }

  const slots = /\/:[^/{}?]+(?:\{(?:\{[\d,]+\}|[^}])+\})?\??|\/\*(?=\/|$)/g
  const count = [...path.matchAll(slots)].length

  if (values.length !== count) {
    const unit = count === 1 ? 'path value' : 'path values'
    throw new Error(
      `Route for ${name} expects ${count} ${unit}, but got ${values.length}.`,
    )
  }

  // A URL reads these as another path, also when they are encoded.
  const unsafe = values.map(String).find((value) => /^\.{0,2}$/.test(value))

  if (unsafe !== undefined) {
    throw new Error(`Route for ${name} cannot hold the path value "${unsafe}".`)
  }

  let index = 0

  return path.replace(
    slots,
    () => `/${encodeURIComponent(String(values[index++]))}`,
  )
}
