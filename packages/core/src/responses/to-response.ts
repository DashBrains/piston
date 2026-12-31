import { type Context } from 'hono'
import { type ContentfulStatusCode } from 'hono/utils/http-status'

export function json(
  c: Context,
  data: unknown,
  status?: ContentfulStatusCode,
): Response {
  // Hono's c.json() replaces a content type that the action chose.
  const type = c.res.headers.get('content-type') ?? 'application/json'

  return c.json(data, status, { 'content-type': type })
}

/** Data becomes JSON. Headers and a status set on the context are kept. */
export function toResponse(
  c: Context,
  result: unknown,
  dataStatus: 200 | 201,
): Response {
  if (result instanceof Response) return result

  const empty = c.body(null)
  // Hono answers 200 when nothing set a status.
  const unset = empty.status === 200

  if (result === undefined) return unset ? c.body(null, 204) : empty

  return json(c, result, unset ? dataStatus : undefined)
}
