import { type Context } from 'hono'
import { type Params, paramsOf } from '../params/index.js'
import { type Before } from './before.js'

type ControllerContext = Context<{ Bindings: Cloudflare.Env }>

/** Answers HTTP requests. Each public method without arguments is an action. */
export abstract class Controller {
  declare static before?: Before
  declare static skipBefore?: Before

  /** The Hono context of the current request. */
  readonly c: ControllerContext

  constructor(c: ControllerContext) {
    this.c = c
  }

  /** The input of the request. Its types come from what checks it. */
  get params(): Params {
    return paramsOf(this.c)
  }
}

/** The names of the actions that a controller defines. */
export type ActionName<C extends Controller> = Exclude<
  { [K in keyof C]-?: C[K] extends () => unknown ? K : never }[keyof C],
  keyof Controller
>

export type ControllerClass<C extends Controller> = (new (
  c: ControllerContext,
) => C) &
  Pick<typeof Controller, 'before' | 'skipBefore'>
