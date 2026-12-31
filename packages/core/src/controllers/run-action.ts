import { type Handler } from 'hono'
import { runRescue } from '../errors/index.js'
import { toResponse } from '../responses/index.js'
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

    try {
      const result = await invoke(controller, action, hooks)

      return toResponse(c, result, create ? 201 : 200)
    } catch (error) {
      return runRescue(c, error, () => controller)
    }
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
