import { type Context } from 'hono'
import { type ContentfulStatusCode } from 'hono/utils/http-status'
import {
  mergeActionResponse,
  mergeResponse,
} from '../errors/finish-response.js'

interface ResponseSource {
  '~response'(request: Request): Promise<Response>
}

export function json(
  c: Context,
  data: unknown,
  status?: ContentfulStatusCode,
): Response {
  // Hono's c.json() replaces a content type that the action chose.
  const type = c.res.headers.get('content-type') ?? 'application/json'

  return c.json(data, status, { 'content-type': type })
}

/** An action can return a response, a response source or data. */
export async function toResponse(
  c: Context,
  result: unknown,
  dataStatus: 200 | 201,
): Promise<Response> {
  if (result instanceof Response) return mergeActionResponse(c, result)

  if (isResponseSource(result)) {
    const response = await result['~response'](c.req.raw)

    return mergeResponse(c, response, 'context')
  }

  const empty = c.body(null)
  // Hono answers 200 when nothing set a status.
  const unset = empty.status === 200

  if (result === undefined) return unset ? c.body(null, 204) : empty

  return json(c, result, unset ? dataStatus : undefined)
}

function isResponseSource(value: unknown): value is ResponseSource {
  return (
    value !== null &&
    typeof value === 'object' &&
    '~response' in value &&
    typeof value['~response'] === 'function'
  )
}
