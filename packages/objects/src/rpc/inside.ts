import { type ObjectClass } from '../durable-object.js'

/** `@pistonjs/core` reads this property without importing this package. */
const insideRequest = Symbol.for('piston.object.request')

/** What travels beside a request, because RPC does not carry it. */
export interface ForwardedRequest {
  readonly block: string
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
  call: <Result>(
    send: (stub: DurableObjectStub) => Promise<Result>,
  ) => Promise<Result>,
): void {
  Object.defineProperty(client, insideRequest, {
    value: {
      owner: object,
      request: (block: string, request: Request): Promise<Response> =>
        call((stub) =>
          // The wrapper of every exported class has this method.
          (stub as unknown as RequestStub)['~piston:request'](
            { block, cf: request.cf },
            request,
          ),
        ),
    },
  })
}
