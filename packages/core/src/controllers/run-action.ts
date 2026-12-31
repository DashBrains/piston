import { type Context, type Handler } from 'hono'
import {
  type ActionName,
  type Controller,
  type ControllerClass,
} from './controller.js'

/** Builds a Hono handler that runs one action on a new controller. */
export function runAction<C extends Controller>(
  controllerClass: ControllerClass<C>,
  action: ActionName<C>,
): Handler {
  return async (c) => {
    const controller = new controllerClass(c)
    const method: unknown = controller[action]

    if (typeof method !== 'function') {
      throw new Error(
        `${controllerClass.name} has no action named ${String(action)}. Check config/routes.ts.`,
      )
    }

    return toResponse(c, await method.call(controller))
  }
}

/** Data becomes JSON. Headers and a status set on the context are kept. */
function toResponse(c: Context, result: unknown): Response {
  if (result instanceof Response) return result

  if (result !== undefined) {
    // Hono's c.json() replaces a content type that the action chose.
    const type = c.res.headers.get('content-type') ?? 'application/json'

    return c.json(result as object, undefined, { 'content-type': type })
  }

  const empty = c.body(null)

  return empty.status === 200 ? c.body(null, 204) : empty
}
