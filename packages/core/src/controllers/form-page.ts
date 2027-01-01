import { toResponse, wantsHtml } from '../responses/index.js'
import { type BeforeHook, beforeHooks, runHooks } from './before.js'
import {
  type Controller,
  type ControllerClass,
  showForm,
  submissions,
} from './controller.js'

/** The action whose page holds the form that sends to another action. */
const pages: ReadonlyMap<PropertyKey, 'new' | 'edit'> = new Map([
  ['create', 'new'],
  ['update', 'edit'],
])

interface FailedForm {
  readonly controller: Controller
  readonly controllerClass: ControllerClass<Controller>
  readonly action: PropertyKey
  readonly error: unknown
  /** The hooks that ran for the action, which do not run again. */
  readonly ran: ReadonlySet<BeforeHook<Controller>>
  readonly invoke: (
    controller: Controller,
    action: PropertyKey,
  ) => Promise<unknown>
}

/**
 * Shows the page of a form again with its errors and what the visitor typed.
 * Returns nothing when the error is not about a form, or no page shows it.
 */
export async function answerFailedForm({
  controller,
  controllerClass,
  action,
  error,
  ran,
  invoke,
}: FailedForm): Promise<Response | undefined> {
  const { c } = controller
  const page = pages.get(action)
  const submission = controller[submissions].forError(error)

  if (page === undefined || !submission?.canBeFixed || !wantsHtml(c)) return
  if (typeof Reflect.get(controller, page) !== 'function') return

  // An error of the page itself goes to rescue once, and does not come back here.
  delete controller[showForm]
  submission.shown = false
  c.status(200)

  try {
    const hooks = beforeHooks(controllerClass, page)

    const response = await runHooks(
      controller,
      hooks.filter((hook) => !ran.has(hook)),
    )

    if (response !== undefined) return response

    c.status(422)
    const answer = await toResponse(c, await invoke(controller, page), 200)

    const isPage = answer.ok || answer.status === 422

    // Without the form, a page would not say what is wrong.
    return isPage && !submission.shown ? undefined : answer
  } catch (pageError) {
    c.status(200)
    controller[submissions].addError(pageError)

    return controller.rescue(pageError)
  }
}
