import { type Context, type Handler, Hono, type MiddlewareHandler } from 'hono'
import { csrf } from 'hono/csrf'
import {
  Controller,
  type ControllerClass,
  runAction,
} from '../controllers/index.js'
import { RouteNotFound, addMissingHeaders, runRescue } from '../errors/index.js'
import { parentId, resourceName } from '../names/index.js'
import { createChannelHandler } from './channel.js'
import { formMethod } from './form-method.js'
import {
  type InsideObjectClass,
  createInsideForwarder,
  createInsideSelector,
  registerInsideApp,
  requireDurableObjectClass,
} from './inside.js'
import { type ActionRoute, rememberPaths } from './path-to.js'
import {
  type InsideRouteBuilder,
  type ResourceOptions,
  type RouteBuilder,
  type RouteMethod,
} from './route-builder.js'
import { requireUniqueParameters, resourcePath, scopePath } from './paths.js'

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
      readonly channel?: true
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
 * Adds the headers that are safe for every application. The application's own
 * win. HSTS and the cross-origin headers are left to it, because they can break
 * its subdomains, its images on other sites and sign-in windows.
 */
const safeHeaders: MiddlewareHandler = async (c, next) => {
  await next()

  addMissingHeaders(c, {
    'referrer-policy': 'strict-origin-when-cross-origin',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'SAMEORIGIN',
    'x-permitted-cross-domain-policies': 'none',
    'x-xss-protection': '0',
  })
}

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

  app.use(safeHeaders)
  app.use(blockOtherSites)
  app.post('*', overrideFormMethod)

  function builder(
    targetApp: Hono,
    prefix: string,
    inside?: {
      readonly object: InsideObjectClass
      readonly routes: DrawnInsideRoute[]
    },
  ): RouteBuilder & { channel(path: string, channel: unknown): void } {
    const insideRoutes = inside?.routes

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
            inside,
          ) as RouteBuilder<never>,
        )
      },
      channel(path, channel) {
        if (inside === undefined) {
          throw new Error(
            'r.channel() must be drawn inside an r.inside() block.',
          )
        }

        const resolved = fullPath(path)
        requireUniqueParameters(resolved)
        const { name, handler } = createChannelHandler(inside.object, channel)

        targetApp.get(resolved, handler)

        inside.routes.push({
          method: 'get',
          path: resolved,
          handlerName: name,
          channel: true,
        })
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

        drawInside(
          builder(innerApp, prefix, {
            object: objectClass,
            routes: collected,
          }) as InsideRouteBuilder<typeof objectClass, never>,
        )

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
            'channel' in route,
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

        nested?.(builder(targetApp, `${path}/:${parentId(name)}`, inside))
      },
    }
  }

  draw(builder(app, ''))

  rememberPaths(
    app,
    drawnActions,
    [safeHeaders, blockOtherSites, overrideFormMethod],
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
