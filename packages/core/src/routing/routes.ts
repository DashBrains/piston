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
import {
  type InsideObjectClass,
  type InsideSelector,
  createInsideForwarder,
  createInsideSelector,
  registerInsideApp,
  requireDurableObjectClass,
} from './inside.js'
import { type ActionRoute, rememberPaths } from './path-to.js'
import { requireUniqueParameters, resourcePath, scopePath } from './paths.js'

type JoinPath<Prefix extends string, Path extends string> = Path extends
  '/' | ''
  ? Prefix extends ''
    ? '/'
    : Prefix
  : Path extends `/${infer Rest}`
    ? `${Prefix}/${Rest}`
    : `${Prefix}/${Path}`

interface RouteMethod<Prefix extends string = ''> {
  <P extends string>(
    path: P,
    handler: Handler<{ Bindings: Cloudflare.Env }, JoinPath<Prefix, P>>,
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

export interface RouteBuilder<Prefix extends string = ''> {
  /** Answers `GET /` (or the current prefix) with an action. */
  root<C extends Controller>(
    controllerClass: ControllerClass<C>,
    action: ActionName<NoInfer<C>>,
  ): void
  get: RouteMethod<Prefix>
  post: RouteMethod<Prefix>
  put: RouteMethod<Prefix>
  patch: RouteMethod<Prefix>
  delete: RouteMethod<Prefix>
  use(...handlers: MiddlewareHandler[]): void
  use(path: string, ...handlers: MiddlewareHandler[]): void
  scope<S extends string>(
    path: S,
    draw: (r: RouteBuilder<JoinPath<Prefix, S>>) => void,
  ): void
  /** Runs the routes inside the selected Durable Object instance. */
  inside<O extends InsideObjectClass>(
    objectClass: O,
    selector: InsideSelector<O, Prefix>,
    draw: (r: RouteBuilder<Prefix>) => void,
  ): void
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

type DrawnInsideRoute =
  | {
      readonly method: Method
      readonly path: string
      readonly controller: ControllerClass<Controller>
      readonly action: PropertyKey
    }
  | {
      readonly method: Method
      readonly path: string
      readonly handlerName: string | null
    }

interface InsideBlock {
  readonly objectClass: InsideObjectClass
  readonly app: Hono
  readonly routes: readonly string[]
}

function insideRouteName({ method, path }: DrawnInsideRoute): string {
  return `${method.toUpperCase()} ${path}`
}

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
  const handlerAliases = new Map<object, string | null>()
  const insideBlocks: InsideBlock[] = []
  const overrideFormMethod = formMethod(app)

  app.use(blockOtherSites)
  app.post('*', overrideFormMethod)

  function builder(
    targetApp: Hono,
    prefix: string,
    insideRoutes?: DrawnInsideRoute[],
  ): RouteBuilder {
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
      targetApp[method](path, handler)

      if (insideRoutes !== undefined) {
        insideRoutes.push({ method, path, controller, action })
      } else {
        drawnActions.push({ path, controller, action, handler })
      }
    }

    function verb(method: Method): RouteMethod {
      return (
        path: string,
        ...target: [Handler] | [ControllerClass<Controller>, PropertyKey]
      ): void => {
        const resolved = fullPath(path)

        if (target.length === 1) {
          const [handler] = target
          targetApp[method](resolved, handler)

          if (insideRoutes !== undefined) {
            insideRoutes.push({
              method,
              path: resolved,
              handlerName: handler.name || null,
            })
          }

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
          targetApp.use(fullPath(path), ...handlers)
        } else {
          targetApp.use(prefix ? `${prefix}/*` : '*', path, ...handlers)
        }
      },
      scope(path, drawScope) {
        drawScope(
          builder(
            targetApp,
            fullPath(scopePath(path)),
            insideRoutes,
          ) as RouteBuilder<never>,
        )
      },
      inside(objectClass, selector, drawInside) {
        if (insideRoutes !== undefined) {
          throw new Error(
            'r.inside() cannot be nested inside another r.inside() block.',
          )
        }

        requireDurableObjectClass(objectClass)
        const selectClient = createInsideSelector(objectClass, selector)
        const innerApp = new Hono()
        const collected: DrawnInsideRoute[] = []

        drawInside(builder(innerApp, prefix, collected) as RouteBuilder<never>)

        insideBlocks.push({
          objectClass,
          app: innerApp,
          routes: collected.map(insideRouteName),
        })

        for (const route of collected) {
          const outerHandler = createInsideForwarder(
            objectClass,
            selectClient,
            insideRouteName(route),
          )

          app[route.method](route.path, outerHandler)

          if ('controller' in route) {
            drawnActions.push({
              path: route.path,
              controller: route.controller,
              action: route.action,
              handler: outerHandler,
            })
          } else {
            handlerAliases.set(outerHandler, route.handlerName)
          }
        }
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

        nested?.(builder(targetApp, `${path}/:${parentId(name)}`, insideRoutes))
      },
    }
  }

  draw(builder(app, ''))

  rememberPaths(
    app,
    drawnActions,
    [blockOtherSites, overrideFormMethod],
    handlerAliases,
  )

  const errorController = applicationController(drawnActions)

  function rescueApplicationError(
    error: unknown,
    c: Context,
  ): Promise<Response> {
    return runRescue(c, error, () => new errorController(c))
  }

  // The first block with a route answers it, so register the first one last.
  for (const block of insideBlocks.toReversed()) {
    registerInsideApp(block.objectClass, block.routes, block.app)
  }

  for (const target of [app, ...insideBlocks.map((block) => block.app)]) {
    target.onError(rescueApplicationError)
    target.notFound((c) => rescueApplicationError(new RouteNotFound(), c))
  }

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
