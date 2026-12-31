import { type Context, type Handler, type Hono } from 'hono'
import { cloneRawRequest } from 'hono/request'
import { ApplicationError } from '../errors/index.js'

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

/** The apps of the `r.inside()` blocks, by class and block. */
const insideApps = new WeakMap<object, Map<string, Hono>>()

interface InsideTransport {
  readonly owner: InsideObjectClass
  request(block: string, request: Request, cf: unknown): Promise<Response>
}

interface LookupObjectClass extends InsideObjectClass {
  readonly lookup?: readonly unknown[]
  findBy?: (lookup: Record<string, string>) => unknown
}

class WebSocketInsideUnsupported extends ApplicationError {
  static override readonly status = 501

  constructor() {
    super(
      'WebSocket upgrades through r.inside() are not supported yet. Channels will add support for them.',
    )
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
  blockKey: string,
  app: Hono,
): void {
  const blocks = insideApps.get(objectClass) ?? new Map<string, Hono>()
  blocks.set(blockKey, app)
  insideApps.set(objectClass, blocks)
}

export interface InsideRequest {
  readonly block: string
  readonly request: Request
  readonly env: unknown
  readonly executionCtx: NonNullable<Parameters<Hono['fetch']>[2]>
}

/** Answers a forwarded request with the routes of its block, inside the object. */
export async function answerInside(
  objectClass: InsideObjectClass,
  { block, request, env, executionCtx }: InsideRequest,
): Promise<Response> {
  const app = insideApps.get(objectClass)?.get(block)

  if (app === undefined) {
    throw new Error(
      `This Worker has no such r.inside(${objectClass.name}) routes. Import config/routes.ts in the Worker that exports ${objectClass.name}.`,
    )
  }

  return app.fetch(request, env, executionCtx)
}

/** Builds an outer route handler that forwards matching requests into the object. */
export function createInsideForwarder(
  objectClass: InsideObjectClass,
  selectClient: (c: Context) => unknown,
  blockKey: string,
): Handler {
  return async (c) => {
    if (c.req.header('upgrade')?.toLowerCase() === 'websocket') {
      throw new WebSocketInsideUnsupported()
    }

    const client = await selectClient(c)
    const transport = readInsideTransport(client, objectClass)
    const { raw } = c.req

    // Middleware or the selector may have read the body. Hono keeps a copy.
    const request = raw.bodyUsed ? await cloneRawRequest(c.req) : raw
    const response = await transport.request(blockKey, request, raw.cf)

    // Merge headers prepared by outer middleware and keep response headers mutable.
    return c.newResponse(response.body, response)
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
