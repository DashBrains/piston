import { type Context, type Handler } from 'hono'
import { beforeHooks } from './before.js'
import { type Controller, type ControllerClass } from './controller.js'

/** Builds a Hono handler that runs one action on a new controller. */
export function runAction(
  controllerClass: ControllerClass<Controller>,
  action: PropertyKey,
  create: boolean,
): Handler {
  const hooks = beforeHooks(controllerClass, action)

  return async (c) => {
    const controller = new controllerClass(c)
    const result = await invoke(controller, action, hooks)

    return toResponse(c, result, create ? 201 : 200)
  }
}

async function invoke(
  controller: Controller,
  action: PropertyKey,
  hooks: ReturnType<typeof beforeHooks>,
): Promise<unknown> {
  for (const hook of hooks) {
    const response = await hook(controller)

    if (response instanceof Response) return response
  }

  const method: unknown = Reflect.get(controller, action)

  if (typeof method !== 'function') {
    throw new Error(
      `${controller.constructor.name} has no action named ${String(action)}. Check config/routes.ts.`,
    )
  }

  return method.call(controller)
}

/** Data becomes JSON. Headers and a status set on the context are kept. */
function toResponse(
  c: Context,
  result: unknown,
  dataStatus: 200 | 201,
): Response {
  if (result instanceof Response) return result

  const empty = c.body(null)
  // Hono answers 200 when nothing set a status.
  const unset = empty.status === 200

  if (result === undefined) return unset ? c.body(null, 204) : empty

  // Hono's c.json() replaces a content type that the action chose.
  const type = c.res.headers.get('content-type') ?? 'application/json'

  return c.json(result as object, unset ? dataStatus : undefined, {
    'content-type': type,
  })
}
