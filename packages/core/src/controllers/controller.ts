import { type Context } from 'hono'
import {
  type ContentfulStatusCode,
  type RedirectStatusCode,
} from 'hono/utils/http-status'
import { type ErrorPage, answerError } from '../errors/index.js'
import { type Params, paramsOf } from '../params/index.js'
import {
  type Layout,
  type RenderOptions,
  type View,
  json,
  render,
} from '../responses/index.js'
import { type Before } from './before.js'

type ControllerContext = Context<{ Bindings: Cloudflare.Env }>

/** Answers HTTP requests. Each public method without arguments is an action. */
export class Controller {
  declare static before?: Before
  declare static skipBefore?: Before
  static layout: Layout | null = null
  static errorPage: ErrorPage | null = null

  /** The Hono context of the current request. */
  readonly c: ControllerContext

  constructor(c: ControllerContext) {
    this.c = c
  }

  /** The input of the request. Its types come from what checks it. */
  get params(): Params {
    return paramsOf(this.c)
  }

  render<P extends object = Record<string, never>>(
    view: View<P>,
    ...[props, options]: Record<never, never> extends P
      ? [props?: NoInfer<P>, options?: RenderOptions]
      : [props: NoInfer<P>, options?: RenderOptions]
  ): Promise<Response> {
    const { layout } = this.constructor as typeof Controller

    return render(this.c, view, {
      layout,
      props: props ?? ({} as P),
      status: options?.status,
    })
  }

  /**
   * Sends the visitor to another page of this site. A location can come from
   * the request, so one on another site throws. Use `this.c.redirect()` for it.
   */
  redirect(location: string, status?: RedirectStatusCode): Response {
    const { method, url } = this.c.req

    if (new URL(location, url).origin !== new URL(url).origin) {
      throw new Error(
        'redirect() only leads to pages of this site. Use this.c.redirect() with an address that you trust to lead to another site.',
      )
    }

    const changesRecord = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)

    return this.c.redirect(location, status ?? (changesRecord ? 303 : 302))
  }

  json(data: unknown, status?: ContentfulStatusCode): Response {
    return json(this.c, data, status)
  }

  /**
   * Answers a request's error. Override it in
   * `ApplicationController` and return `super.rescue(error)` for the rest.
   */
  rescue(error: unknown): Response | Promise<Response> {
    const { errorPage, layout } = this.constructor as typeof Controller

    return answerError(error, this.c, { errorPage, layout })
  }
}

/**
 * The names of the actions that a controller defines. TypeScript does not infer
 * what a method returns to compare it with void, so an action can call
 * `pathTo()` with its own controller.
 */
export type ActionName<C extends Controller> = Exclude<
  { [K in keyof C]-?: C[K] extends () => void ? K : never }[keyof C],
  keyof Controller
>

export type ControllerClass<C extends Controller> = (new (
  c: ControllerContext,
) => C) &
  Pick<typeof Controller, 'before' | 'skipBefore'>
