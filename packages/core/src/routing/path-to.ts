import { type Hono } from 'hono'
import { findTargetHandler, isMiddleware } from 'hono/utils/handler'
import {
  type ActionName,
  type Controller,
  type ControllerClass,
} from '../controllers/index.js'

export type RouteMethodName = string

export interface ActionRoute {
  readonly path: string
  readonly controller: ControllerClass<Controller>
  readonly action: PropertyKey
  readonly handler: object
}

export interface HandlerRoute {
  readonly method: RouteMethodName
  readonly path: string
  readonly handler: string | null
}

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

const pistonApps = new WeakSet<Hono>()
const internalHandlers = new WeakSet<object>()
const handlerAliases = new WeakMap<object, string | null>()

const actionTargets = new WeakMap<
  object,
  {
    readonly controller: ControllerClass<Controller>
    readonly action: PropertyKey
  }
>()

/** Replaces what an earlier call drew, because a dev server draws again. */
export function rememberPaths(
  app: Hono,
  actions: readonly ActionRoute[],
  internal: readonly object[],
  aliases?: ReadonlyMap<object, string | null>,
): void {
  pistonApps.add(app)

  for (const handler of internal) {
    internalHandlers.add(handler)
  }

  if (aliases !== undefined) {
    for (const [handler, name] of aliases) {
      handlerAliases.set(handler, name)
    }
  }

  for (const route of actions) {
    actionTargets.set(route.handler, {
      controller: route.controller,
      action: route.action,
    })
  }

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

/** Returns every route on a Piston Hono app in matching order. */
export function routesOf(app: Hono): readonly RouteEntry[] | undefined {
  if (!pistonApps.has(app)) return undefined

  const entries: RouteEntry[] = []

  for (const route of app.routes) {
    const target = findTargetHandler(route.handler)

    if (internalHandlers.has(target)) continue

    const action = actionTargets.get(target)

    if (action !== undefined) {
      entries.push({
        method: route.method,
        path: route.path,
        controller: action.controller.name,
        action: String(action.action),
      })

      continue
    }

    if (handlerAliases.has(target)) {
      entries.push({
        method: route.method,
        path: route.path,
        handler: handlerAliases.get(target) ?? null,
      })

      continue
    }

    if (isMiddleware(target)) continue

    entries.push({
      method: route.method,
      path: route.path,
      handler: target.name || null,
    })
  }

  return entries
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
