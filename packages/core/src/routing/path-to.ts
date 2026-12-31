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

export function rememberPaths(routes: readonly ActionRoute[]): void {
  for (const { controller, action, path } of routes) {
    let actions = paths.get(controller)

    if (!actions) {
      actions = new Map()
      paths.set(controller, actions)
    }

    if (!actions.has(action)) actions.set(action, path)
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

  if (path === undefined) throw new Error(`No route for ${name}.`)

  const slots = /\/:[^/{}?]+(?:\{(?:\{[\d,]+\}|[^}])+\})?\??|\/\*(?=\/|$)/g
  const count = [...path.matchAll(slots)].length

  if (values.length !== count) {
    const unit = count === 1 ? 'path value' : 'path values'
    throw new Error(
      `Route for ${name} expects ${count} ${unit}, but got ${values.length}.`,
    )
  }

  let index = 0

  return path.replace(
    slots,
    () => `/${encodeURIComponent(String(values[index++]))}`,
  )
}
