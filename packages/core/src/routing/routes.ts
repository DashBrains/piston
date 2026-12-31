import { type Context, type Handler, Hono, type MiddlewareHandler } from 'hono'
import { csrf } from 'hono/csrf'
import {
  type ActionName,
  Controller,
  type ControllerClass,
  runAction,
} from '../controllers/index.js'
import { RouteNotFound, runRescue } from '../errors/index.js'
import { formMethod } from './form-method.js'
import { type ActionRoute, rememberPaths } from './path-to.js'
import { parentId, resourceName } from './resource-name.js'
import { ThrownValue, preserveThrownValue } from './thrown-value.js'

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

export interface RouteBuilder {
  /** Answers `GET /` with an action. */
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
  resources(
    controllerClass: ControllerClass<Controller>,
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
  const actionRoutes: ActionRoute[] = []

  app.use(blockOtherSites)
  app.post('*', formMethod(app))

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
      app[method](path, runAction(controller, action, create))
      actionRoutes.push({ controller, action, path })
    }

    function verb(method: Method): RouteMethod {
      return (
        path: string,
        ...target: [Handler] | [ControllerClass<Controller>, PropertyKey]
      ): void => {
        if (target.length === 1) {
          app[method](fullPath(path), preserveThrownValue(target[0]))

          return
        }

        addAction(method, fullPath(path), ...target)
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
          app.use(fullPath(path), ...handlers.map(preserveThrownValue))
        } else {
          app.use(
            prefix ? `${prefix}/*` : '*',
            ...[path, ...handlers].map(preserveThrownValue),
          )
        }
      },
      resources(controller, nested) {
        const name = resourceName(controller.name)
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
  rememberPaths(actionRoutes)

  const errorController = applicationController(actionRoutes)

  function rescueApplicationError(
    error: unknown,
    c: Context,
  ): Promise<Response> {
    return runRescue(c, error, () => new errorController(c))
  }

  app.onError((error, c) =>
    rescueApplicationError(
      error instanceof ThrownValue ? error.cause : error,
      c,
    ),
  )

  app.notFound((c) => rescueApplicationError(new RouteNotFound(), c))

  return app
}

function applicationController(
  routes: readonly ActionRoute[],
): ControllerClass<Controller> {
  for (const { controller } of routes) {
    let ancestor: ControllerClass<Controller> | null = controller

    while (ancestor && ancestor !== Controller) {
      if (ancestor.name === 'ApplicationController') return ancestor

      ancestor = Object.getPrototypeOf(ancestor)
    }
  }

  return Controller
}
