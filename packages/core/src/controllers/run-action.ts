import { type Handler } from 'hono'
import { mergeActionResponse, runRescue } from '../errors/index.js'
import { toResponse } from '../responses/index.js'
import { beforeHooks, runHooks } from './before.js'
import {
  type Controller,
  type ControllerClass,
  showForm,
  submissions,
} from './controller.js'
import { answerFailedForm } from './form-page.js'

/** Builds a Hono handler that runs one action on a new controller. */
export function runAction(
  controllerClass: ControllerClass<Controller>,
  action: PropertyKey,
  create: boolean,
): Handler {
  const hooks = beforeHooks(controllerClass, action)

  return async (c) => {
    const controller = new controllerClass(c)
    const ran = new Set<(typeof hooks)[number]>()

    controller[showForm] = (error) =>
      answerFailedForm({
        controller,
        controllerClass,
        action,
        error,
        ran,
        invoke,
      })

    try {
      const response = await runHooks(controller, hooks, ran)

      if (response !== undefined) return mergeActionResponse(c, response)

      const result = await invoke(controller, action)

      return await toResponse(c, result, create ? 201 : 200)
    } catch (error) {
      controller[submissions].addError(error)

      return runRescue(c, error, () => controller)
    }
  }
}

async function invoke(
  controller: Controller,
  action: PropertyKey,
): Promise<unknown> {
  const method: unknown = Reflect.get(controller, action)

  if (typeof method !== 'function') {
    throw new Error(
      `${controller.constructor.name} has no action named ${String(action)}. Check config/routes.ts.`,
    )
  }

  return method.call(controller)
}
