import { type Context, type Handler, type Hono } from 'hono'
import { cloneRawRequest } from 'hono/request'
import { ApplicationError, mergeResponse } from '../errors/index.js'
import { isWebSocketUpgrade, requireChannelRequest } from './channel.js'

const objectClassSymbol = Symbol.for('piston.object.class')
const insideRequestSymbol = Symbol.for('piston.object.request')

export interface InsideObjectClass<T extends object = object> {
  readonly name: string
  readonly prototype: T
}

export interface InsideClient<T extends object = object> {
  readonly '~object': (instance: T) => T
}

/** The field of a class whose `static lookup` has exactly one. */
type LookupKey<O> = O extends {
  readonly lookup: readonly [infer Key extends string]
}
  ? Key
  : never

export type InsideSelector<
  O extends InsideObjectClass,
  Prefix extends string = '',
> =
  | (LookupKey<O> extends never ? never : { readonly by: LookupKey<O> })
  | ((
      c: Context<{ Bindings: Cloudflare.Env }, Prefix>,
    ) =>
      InsideClient<O['prototype']> | PromiseLike<InsideClient<O['prototype']>>)

/**
 * The app of the `r.inside()` block that answers each route of a class. The
 * route is the key because an object can still run the code from before a
 * deploy, and the routes that both versions have must keep working.
 */
const insideApps = new WeakMap<object, Map<string, Hono>>()

interface InsideTransport {
  readonly owner: InsideObjectClass
  request(route: string, request: Request, cf: unknown): Promise<Response>
  upgrade(route: string, request: Request): Promise<Response>
}

interface LookupObjectClass extends InsideObjectClass {
  readonly lookup?: readonly unknown[]
  findBy?: (lookup: Record<string, string>) => unknown
}

class WebSocketInsideUnsupported extends ApplicationError {
  static override readonly status = 501

  constructor() {
    super('WebSocket upgrades through r.inside() require an r.channel() route.')
  }
}

/** Verifies that `r.inside()` received a subclass of Piston's `DurableObject`. */
export function requireDurableObjectClass(
  value: unknown,
): asserts value is LookupObjectClass {
  if (
    typeof value === 'function' &&
    objectClassSymbol in value &&
    !Object.hasOwn(value, objectClassSymbol)
  ) {
    return
  }

  const name =
    typeof value === 'function' && value.name !== ''
      ? value.name
      : String(value)

  throw new TypeError(
    `${name} is not a Durable Object class. Extend ApplicationObject (or DurableObject from @pistonjs/objects) to use it with r.inside().`,
  )
}

/** Resolves either `{ by }` or a selector function into one request lookup. */
export function createInsideSelector(
  objectClass: LookupObjectClass,
  selector: unknown,
): (c: Context) => unknown {
  if (typeof selector === 'function') {
    return selector as (c: Context) => unknown
  }

  if (
    selector !== null &&
    typeof selector === 'object' &&
    'by' in selector &&
    typeof selector.by === 'string' &&
    selector.by.trim() !== ''
  ) {
    const key = selector.by

    if (
      objectClass.findBy === undefined ||
      objectClass.lookup?.length !== 1 ||
      objectClass.lookup[0] !== key
    ) {
      throw new TypeError(
        `r.inside(${objectClass.name}, { by: '${key}' }) needs static lookup = ['${key}'] as const on ${objectClass.name}. For any other lookup, pass a function that returns the object.`,
      )
    }

    const findBy = objectClass.findBy.bind(objectClass)

    return (c) => findBy({ [key]: new URL(c.req.url).hostname })
  }

  throw new TypeError(
    `r.inside(${objectClass.name}) needs { by: 'domain' } or a selector function.`,
  )
}

/** Remembers an `r.inside()` inner app so the object wrapper can serve it. */
export function registerInsideApp(
  objectClass: InsideObjectClass,
  routes: readonly string[],
  app: Hono,
): void {
  const apps = insideApps.get(objectClass) ?? new Map<string, Hono>()
  for (const route of routes) apps.set(route, app)
  insideApps.set(objectClass, apps)
}

export interface InsideRequest {
  /** The method and path pattern that the outer app matched. */
  readonly route: string
  readonly request: Request
  readonly env: unknown
  readonly executionCtx: NonNullable<Parameters<Hono['fetch']>[2]>
}

/** Answers a forwarded request with the routes of its block, inside the object. */
export async function answerInside(
  objectClass: InsideObjectClass,
  { route, request, env, executionCtx }: InsideRequest,
): Promise<Response> {
  const app = insideApps.get(objectClass)?.get(route)

  if (app === undefined) {
    throw new Error(
      `This Worker has no route ${route} in r.inside(${objectClass.name}). An object can run the code from before a deploy for a few minutes. In a custom Worker entry, import config/routes.ts where ${objectClass.name} is exported.`,
    )
  }

  return app.fetch(request, env, executionCtx)
}

/** Builds an outer route handler that forwards matching requests into the object. */
export function createInsideForwarder(
  objectClass: InsideObjectClass,
  selectClient: (c: Context) => unknown,
  route: string,
  channel: boolean,
): Handler {
  return async (c) => {
    if (channel) {
      requireChannelRequest(c)
    } else if (isWebSocketUpgrade(c)) {
      throw new WebSocketInsideUnsupported()
    }

    const client = await selectClient(c)
    const transport = readInsideTransport(client, objectClass)
    const { raw } = c.req

    // Middleware or the selector may have read the body. Hono keeps a copy.
    const request = raw.bodyUsed ? await cloneRawRequest(c.req) : raw

    const response = channel
      ? await transport.upgrade(route, request)
      : await transport.request(route, request, raw.cf)

    return mergeResponse(c, response)
  }
}

function readInsideTransport(
  client: unknown,
  objectClass: InsideObjectClass,
): InsideTransport {
  if (
    client === null ||
    typeof client !== 'object' ||
    !(insideRequestSymbol in client)
  ) {
    throw new TypeError(
      `r.inside(${objectClass.name}) expected a client from ${objectClass.name}.get(), named() or findBy().`,
    )
  }

  const transport = Reflect.get(client, insideRequestSymbol) as InsideTransport

  if (transport.owner !== objectClass) {
    throw new TypeError(
      `r.inside(${objectClass.name}) received a client for ${transport.owner.name} instead of ${objectClass.name}.`,
    )
  }

  return transport
}
