import { type ObjectClass } from '../durable-object.js'

/** `@pistonjs/core` reads this property without importing this package. */
const insideRequest = Symbol.for('piston.object.request')
const upgradeKey = '~piston:channel'

type ForwardedUpgrade = Pick<ForwardedRequest, 'route' | 'name'>

export function forwardedUpgrade(
  request: Request,
): ForwardedUpgrade | undefined {
  const forwarded: unknown = request.cf?.[upgradeKey]

  if (
    forwarded !== null &&
    typeof forwarded === 'object' &&
    'route' in forwarded &&
    typeof forwarded.route === 'string' &&
    'name' in forwarded &&
    typeof forwarded.name === 'string'
  ) {
    return { route: forwarded.route, name: forwarded.name }
  }
}

/** What travels beside a request, because RPC does not carry it. */
export interface ForwardedRequest {
  readonly route: string
  /** Cloudflare leaves `ctx.id.name` empty when an ID opened the object. */
  readonly name: string
  readonly cf?: unknown
}

interface RequestStub {
  '~piston:request'(
    forwarded: ForwardedRequest,
    request: Request,
  ): Promise<Response>
}

/** Lets `r.inside` send requests through a client, without a public method. */
export function addInsideRequest(
  client: object,
  object: ObjectClass,
  name: string,
  call: <Result>(
    send: (stub: DurableObjectStub) => Promise<Result>,
  ) => Promise<Result>,
): void {
  Object.defineProperty(client, insideRequest, {
    value: {
      owner: object,
      upgrade: (route: string, request: Request): Promise<Response> =>
        call((stub) =>
          stub.fetch(
            new Request(request, {
              cf: { ...request.cf, [upgradeKey]: { route, name } },
            }),
          ),
        ),
      request: (
        route: string,
        request: Request,
        cf: unknown,
      ): Promise<Response> =>
        call((stub) =>
          // The wrapper of every exported class has this method.
          (stub as unknown as RequestStub)['~piston:request'](
            { route, name, cf },
            request,
          ),
        ),
    },
  })
}
