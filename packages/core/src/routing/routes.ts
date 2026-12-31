import { type Context, type Handler, Hono, type MiddlewareHandler } from 'hono'
import { csrf } from 'hono/csrf'
import {
  type ActionName,
  Controller,
  type ControllerClass,
  runAction,
} from '../controllers/index.js'
import { RouteNotFound, runRescue } from '../errors/index.js'
import { parentId, resourceName } from '../names/index.js'
import { formMethod } from './form-method.js'
import { type ActionRoute, rememberPaths } from './path-to.js'
import { requireUniqueParameters, resourcePath, scopePath } from './paths.js'

interface RouteMethod {
  <P extends string>(
    path: P,
    handler: Handler<{ Bindings: Cloudflare.Env }, P>,
  ): void
  <C extends Controller>(
    path: string,
    controllerClass: ControllerClass<C>,
    action: ActionName<NoInfer<C>>,
  ): void
}

export interface ResourceOptions {
  readonly path?: string | undefined
}

export interface RouteBuilder {
  /** Answers `GET /` (or the current prefix) with an action. */
  root<C extends Controller>(
    controllerClass: ControllerClass<C>,
    action: ActionName<NoInfer<C>>,
  ): void
  get: RouteMethod
  post: RouteMethod
  put: RouteMethod
  patch: RouteMethod
  delete: RouteMethod
  use(...handlers: MiddlewareHandler[]): void
  use(path: string, ...handlers: MiddlewareHandler[]): void
  scope(path: string, draw: (r: RouteBuilder) => void): void
  resources(
    controllerClass: ControllerClass<Controller>,
    nested?: (r: RouteBuilder) => void,
  ): void
  resources(
    controllerClass: ControllerClass<Controller>,
    options: ResourceOptions,
    nested?: (r: RouteBuilder) => void,
  ): void
}

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete'

const resourceRoutes = [
  ['index', '', 'get'],
  ['new', '/new', 'get'],
  ['create', '', 'post'],
  ['show', '/:id', 'get'],
  ['edit', '/:id/edit', 'get'],
  ['update', '/:id', 'patch', 'put'],
  ['destroy', '/:id', 'delete'],
] as const

const checkOrigin = csrf()

/**
 * Blocks form posts that a browser sends from another site. Every browser since
 * 2020 sends one of these headers with a post, so a request without both comes
 * from a program, such as a webhook, and carries no visitor's cookies.
 */
const blockOtherSites: MiddlewareHandler = (c, next) =>
  c.req.header('origin') === undefined &&
  c.req.header('sec-fetch-site') === undefined
    ? next()
    : checkOrigin(c, next)

/** Draws the application's routes and returns the Hono app that serves them. */
export function routes(draw: (r: RouteBuilder) => void): Hono {
  const app = new Hono()
  const drawnActions: ActionRoute[] = []
  const overrideFormMethod = formMethod(app)

  app.use(blockOtherSites)
  app.post('*', overrideFormMethod)

  function builder(prefix: string): RouteBuilder {
    // Hono accepts paths with or without a leading slash.
    const fullPath = (path: string): string =>
      path === '/' || path === ''
        ? prefix || '/'
        : `${prefix}/${path.replace(/^\//, '')}`

    function addAction(
      method: Method,
      path: string,
      controller: ControllerClass<Controller>,
      action: PropertyKey,
      create = false,
    ): void {
      requireUniqueParameters(path)
      const handler = runAction(controller, action, create)
      app[method](path, handler)

      drawnActions.push({ path, controller, action, handler })
    }

    function verb(method: Method): RouteMethod {
      return (
        path: string,
        ...target: [Handler] | [ControllerClass<Controller>, PropertyKey]
      ): void => {
        const resolved = fullPath(path)

        if (target.length === 1) {
          const [handler] = target
          app[method](resolved, handler)

          return
        }

        addAction(method, resolved, ...target)
      }
    }

    return {
      root: (controller, action) =>
        addAction('get', fullPath('/'), controller, action),
      get: verb('get'),
      post: verb('post'),
      put: verb('put'),
      patch: verb('patch'),
      delete: verb('delete'),
      use(path: string | MiddlewareHandler, ...handlers: MiddlewareHandler[]) {
        if (typeof path === 'string') {
          app.use(fullPath(path), ...handlers)
        } else {
          app.use(prefix ? `${prefix}/*` : '*', path, ...handlers)
        }
      },
      scope(path, draw) {
        draw(builder(fullPath(scopePath(path))))
      },
      resources(
        controller: ControllerClass<Controller>,
        optionsOrNested?: ResourceOptions | ((r: RouteBuilder) => void),
        maybeNested?: (r: RouteBuilder) => void,
      ) {
        const options =
          typeof optionsOrNested === 'function' ? undefined : optionsOrNested

        const nested =
          typeof optionsOrNested === 'function' ? optionsOrNested : maybeNested

        const name =
          options?.path === undefined
            ? resourceName(controller.name)
            : resourcePath(options.path)

        const path = fullPath(name)

        const actions = resourceRoutes.filter(
          ([action]) => typeof controller.prototype[action] === 'function',
        )

        if (actions.length === 0) {
          throw new Error(
            `${controller.name} defines no resource actions. Add one of ${resourceRoutes.map(([action]) => action).join(', ')}.`,
          )
        }

        for (const [action, suffix, ...methods] of actions) {
          for (const method of methods) {
            addAction(
              method,
              `${path}${suffix}`,
              controller,
              action,
              action === 'create',
            )
          }
        }

        nested?.(builder(`${path}/:${parentId(name)}`))
      },
    }
  }

  draw(builder(''))
  rememberPaths(app, drawnActions, [blockOtherSites, overrideFormMethod])

  const errorController = applicationController(drawnActions)

  function rescueApplicationError(
    error: unknown,
    c: Context,
  ): Promise<Response> {
    return runRescue(c, error, () => new errorController(c))
  }

  app.onError(rescueApplicationError)

  app.notFound((c) => rescueApplicationError(new RouteNotFound(), c))

  return app
}

function applicationController(
  actions: readonly ActionRoute[],
): ControllerClass<Controller> {
  for (const route of actions) {
    let ancestor: ControllerClass<Controller> | null = route.controller

    while (ancestor && ancestor !== Controller) {
      if (ancestor.name === 'ApplicationController') return ancestor

      ancestor = Object.getPrototypeOf(ancestor)
    }
  }

  return Controller
}
