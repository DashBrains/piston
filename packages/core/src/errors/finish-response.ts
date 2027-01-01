import { type Context } from 'hono'

/** Headers that describe the body that an action was building. */
const bodyHeaders = [
  'accept-ranges',
  'content-disposition',
  'content-encoding',
  'content-language',
  'content-length',
  'content-range',
  'etag',
  'last-modified',
] as const

/** Drops what describes the answer that failed, such as its file name. */
export function forgetBody(c: Context): void {
  for (const name of bodyHeaders) c.header(name, undefined)
}

/**
 * Adds the headers of the request, such as those of a middleware, and keeps
 * caches from storing the error or sending a page to a JSON client.
 */
export function finishResponse(c: Context, response: Response): Response {
  const headers = combineHeaders(c.res.headers, response.headers)
  headers.delete('cache-control')
  headers.set('vary', combineVary([headers.get('vary'), 'Accept']))

  // An action and its rescue can both send the cookies of this request.
  setCookies(headers, new Set(headers.getSetCookie()))

  return replaceResponse(c, response, headers)
}

/** Answers with a finished response and adds the headers of the request. */
export function mergeResponse(
  c: Context,
  response: Response,
  prefer: 'response' | 'context' = 'response',
): Response {
  return replaceResponse(
    c,
    response,
    combineHeaders(c.res.headers, response.headers, prefer),
  )
}

/** All cookies and `vary` names are kept, regardless of precedence. */
function combineHeaders(
  before: Headers,
  response: Headers,
  prefer: 'response' | 'context' = 'response',
): Headers {
  const [base, winner] =
    prefer === 'context' ? [response, before] : [before, response]

  const headers = new Headers(base)
  const vary = combineVary([before.get('vary'), response.get('vary')])

  // The last cookie of a name wins in a browser, so keep them all in order.
  const cookies = [...base.getSetCookie(), ...winner.getSetCookie()]

  if (prefer === 'response') headers.delete('content-type')

  for (const [name, value] of winner) headers.set(name, value)

  setCookies(headers, cookies)

  if (vary !== '') headers.set('vary', vary)

  return headers
}

function setCookies(headers: Headers, cookies: Iterable<string>): void {
  headers.delete('set-cookie')
  for (const cookie of cookies) headers.append('set-cookie', cookie)
}

function replaceResponse(
  c: Context,
  response: Response,
  headers: Headers,
): Response {
  // Hono lets the old headers win over those of a new response, except when
  // there is no old response.
  c.res = undefined

  c.res = new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    webSocket: response.webSocket,
    headers,
  })

  return c.res
}

function combineVary(values: readonly (string | null)[]): string {
  const names = new Map<string, string>()

  for (const value of values) {
    for (const part of value?.split(',') ?? []) {
      const name = part.trim()
      const key = name.toLowerCase()

      if (name !== '' && !names.has(key)) names.set(key, name)
    }
  }

  return names.has('*') ? '*' : [...names.values()].join(', ')
}
