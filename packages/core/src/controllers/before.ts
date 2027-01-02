import {
  type ActionName,
  type Controller,
  type ControllerClass,
} from './controller.js'

type Selection<Action> =
  | { readonly only: readonly Action[]; readonly except?: never }
  | { readonly except: readonly Action[]; readonly only?: never }

export type BeforeHook<C> = {
  // Written as a method, so that TypeScript accepts a subclass's narrower list
  // in place of the one it inherits.
  call(controller: C): Response | void | Promise<Response | void>
}['call']

/** Hooks in declaration order, optionally limited to a controller's actions. */
export type Before<C extends Controller = never> = readonly (readonly [
  BeforeHook<[C] extends [never] ? Controller : C>,
  Selection<[C] extends [never] ? PropertyKey : ActionName<C>>?,
])[]

export function beforeHooks(
  controllerClass: ControllerClass<Controller>,
  action: PropertyKey,
): readonly BeforeHook<Controller>[] {
  const own = (key: 'before' | 'skipBefore'): Before =>
    (Object.hasOwn(controllerClass, key) && controllerClass[key]) || []

  const matching = (list: Before): BeforeHook<Controller>[] =>
    list
      .filter(([, selection]) => appliesTo(action, selection))
      .map(([hook]) => hook)

  const base: ControllerClass<Controller> | null =
    Object.getPrototypeOf(controllerClass)

  const inherited = base ? beforeHooks(base, action) : []

  // A skip covers this class and its base classes. A subclass can add the
  // hook again, so a skipped login check never stays off in secret.
  const skipped = new Set(matching(own('skipBefore')))

  return [...inherited, ...matching(own('before'))].filter(
    (hook) => !skipped.has(hook),
  )
}

/** Runs hooks until one answers. `ran` collects those that did not throw. */
export async function runHooks(
  controller: Controller,
  hooks: readonly BeforeHook<Controller>[],
  ran?: Set<BeforeHook<Controller>>,
): Promise<Response | undefined> {
  for (const hook of hooks) {
    const response = await hook(controller)
    ran?.add(hook)

    if (response instanceof Response) return response

    // TypeScript misses this in some lists, and an ignored false lets the
    // request through.
    if (response !== undefined) {
      throw new TypeError(
        'A before hook must return a Response or nothing. Call authorize() or throw an error to stop a request.',
      )
    }
  }
}

function appliesTo(
  action: PropertyKey,
  selection: Selection<PropertyKey> | undefined,
): boolean {
  if (selection?.only) return selection.only.includes(action)

  return !selection?.except?.includes(action)
}
