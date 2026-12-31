import {
  type ActionName,
  type Controller,
  type ControllerClass,
} from '../controllers/index.js'

export interface ActionRoute {
  readonly controller: ControllerClass<Controller>
  readonly action: PropertyKey
  readonly path: string
}

const paths = new WeakMap<
  ControllerClass<Controller>,
  Map<PropertyKey, string>
>()

/** Replaces what an earlier call drew, because a dev server draws again. */
export function rememberPaths(routes: readonly ActionRoute[]): void {
  for (const [controller, drawn] of Map.groupBy(
    routes,
    (route) => route.controller,
  )) {
    // The first route of an action wins, and a Map keeps the last one.
    const actions = drawn
      .toReversed()
      .map(({ action, path }) => [action, path] as const)

    paths.set(controller, new Map(actions))
  }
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
