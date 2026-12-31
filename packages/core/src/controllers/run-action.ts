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
    // ActionName only allows methods without arguments, which TypeScript
    // cannot see through a generic key.
    const method = controller[action] as () => unknown

    return toResponse(c, await method.call(controller))
  }
}

function toResponse(c: Context, result: unknown): Response {
  if (result instanceof Response) return result
  if (result === undefined) return c.body(null, 204)

  return Response.json(result, { headers: c.res.headers })
}
