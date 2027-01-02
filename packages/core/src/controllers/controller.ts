import { type Context } from 'hono'
import {
  type ContentfulStatusCode,
  type RedirectStatusCode,
} from 'hono/utils/http-status'
import { Cookies } from '../cookies/index.js'
import { type ErrorPage, NotAllowed, answerError } from '../errors/index.js'
import {
  type Form,
  type FormSubject,
  FormBuilder,
  Submissions,
  readFields,
  subjectKey,
} from '../forms/index.js'
import { snakeCase } from '../names/index.js'
import { type Params, paramsOf } from '../params/index.js'
import { type Policy } from '../policies/index.js'
import {
  type Layout,
  type RenderOptions,
  type View,
  json,
  render,
  wantsHtml,
} from '../responses/index.js'
import { type Before } from './before.js'
import { visitorNetwork } from './visitor-network.js'

type ControllerContext = Context<{ Bindings: Cloudflare.Env }>

type RuleResult = boolean | Promise<boolean>

type PolicyCall<P> = {
  [K in Exclude<keyof P, 'user'>]-?: P[K] extends (
    ...args: infer Args
  ) => RuleResult
    ? [rule: K, ...args: Args]
    : never
}[Exclude<keyof P, 'user'>]

export const submissions = Symbol('submissions')
export const showForm = Symbol('showForm')

/** Answers HTTP requests. Each public method without arguments is an action. */
export class Controller {
  declare static before?: Before
  declare static skipBefore?: Before
  static layout: Layout | null = null
  static errorPage: ErrorPage | null = null

  /** The Hono context of the current request. */
  readonly c: ControllerContext
  readonly [submissions] = new Submissions();
  /** Shows the page of a failed form again, or returns nothing without one. */
  declare [showForm]?: (error: unknown) => Promise<Response | undefined>
  readonly #formNames = new Set<string>()
  #cookies?: Cookies

  constructor(c: ControllerContext) {
    this.c = c
  }

  /** The cookies of this request. */
  get cookies(): Cookies {
    return (this.#cookies ??= new Cookies(this.c))
  }

  /** The input of the request. Its types come from what checks it. */
  get params(): Params {
    return paramsOf(this.c, this[submissions])
  }

  /** Whether a browser asks for a page. Other clients get JSON errors. */
  get wantsHtml(): boolean {
    return wantsHtml(this.c)
  }

  /**
   * Who to count in a rate limit: the visitor's IPv4 address, or the /64
   * network of an IPv6 address. It is `local` for a request that did not pass
   * through Cloudflare.
   */
  get visitorNetwork(): string {
    return visitorNetwork(this.c)
  }

  /**
   * Describes a form for a view, with what this request typed and its errors. An
   * action that catches an error passes it here. The form shows `InvalidInput`
   * and `RecordInvalid`, and any other error is thrown again.
   */
  form<Subject extends FormSubject>(
    subject: Subject,
    error?: unknown,
  ): Form<
    Subject extends abstract new (values: never) => infer Instance
      ? Instance
      : Subject
  > {
    const key = subjectKey(subject)
    const name = snakeCase(key.type.name)
    let prefix = name

    for (let copy = 2; this.#formNames.has(prefix); copy++) {
      prefix = `${name}_${copy}`
    }

    this.#formNames.add(prefix)

    if (error !== undefined) this[submissions].attachError(subject, error)

    const submission = this[submissions].forSubject(subject)

    if (submission !== undefined) submission.shown = true

    return new FormBuilder(readFields(subject, key), prefix, submission)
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

  /** Runs a rule for the controller's user and throws if it denies the action. */
  async authorize<User, P extends Policy<User>>(
    this: Controller & { readonly user: NoInfer<User> },
    policy: new (user: User) => P,
    ...call: PolicyCall<NoInfer<P>>
  ): Promise<void> {
    if (!(await this.allows<User, P>(policy, ...call))) throw new NotAllowed()
  }

  /** Runs a rule for the controller's user. Only true grants permission. */
  async allows<User, P extends Policy<User>>(
    this: Controller & { readonly user: NoInfer<User> },
    policy: new (user: User) => P,
    ...[rule, ...args]: PolicyCall<NoInfer<P>>
  ): Promise<boolean> {
    const instance = new policy(this.user)
    // PolicyCall ties each rule name to its own arguments and result type.
    const check = instance[rule] as (...args: unknown[]) => RuleResult

    return (await check.apply(instance, args)) === true
  }

  /**
   * Answers a request's error. Override it in
   * `ApplicationController` and return `super.rescue(error)` for the rest.
   */
  rescue(error: unknown): Response | Promise<Response> {
    return this.#answer(error)
  }

  async #answer(error: unknown): Promise<Response> {
    const { errorPage, layout } = this.constructor as typeof Controller
    const form = await this[showForm]?.(error)

    return form ?? answerError(error, this.c, { errorPage, layout })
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
