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
  const headers = combineHeaders(
    c.res.headers,
    response.headers,
    'response',
    true,
  )

  headers.delete('cache-control')
  headers.set('vary', combineVary([headers.get('vary'), 'Accept']))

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
    combineHeaders(c.res.headers, response.headers, prefer, false),
  )
}

/**
 * Merges headers set on this context into a response returned by its action or
 * before hook, without duplicating cookies that Hono already copied from `c`.
 */
export function mergeActionResponse(c: Context, response: Response): Response {
  return replaceResponse(
    c,
    response,
    combineHeaders(c.res.headers, response.headers, 'response', true),
  )
}

/**
 * Adds headers that the response does not have. It makes a new response, which
 * Hono's secureHeaders() does not, because the headers of `fetch()` and
 * `Response.redirect()` cannot change.
 */
export function addMissingHeaders(
  c: Context,
  defaults: Readonly<Record<string, string>>,
): void {
  const headers = new Headers(c.res.headers)

  for (const [name, value] of Object.entries(defaults)) {
    if (!headers.has(name)) headers.set(name, value)
  }

  replaceResponse(c, c.res, headers)
}

/** All cookies and `vary` names are kept, regardless of precedence. */
function combineHeaders(
  before: Headers,
  response: Headers,
  prefer: 'response' | 'context',
  sameContext: boolean,
): Headers {
  const [base, winner] =
    prefer === 'context' ? [response, before] : [before, response]

  const headers = new Headers(base)
  const vary = combineVary([before.get('vary'), response.get('vary')])

  // The last cookie of a name wins in a browser, so keep them all in order.
  const cookies = sameContext
    ? mergeSameContextCookies(base.getSetCookie(), winner.getSetCookie())
    : [...base.getSetCookie(), ...winner.getSetCookie()]

  if (prefer === 'response') headers.delete('content-type')

  for (const [name, value] of winner) headers.set(name, value)

  setCookies(headers, cookies)

  if (vary !== '') headers.set('vary', vary)

  return headers
}

function mergeSameContextCookies(
  before: readonly string[],
  response: readonly string[],
): string[] {
  let shared = 0

  while (
    shared < before.length &&
    shared < response.length &&
    before[shared] === response[shared]
  ) {
    shared++
  }

  return [...before, ...response.slice(shared)]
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

  // Copying the response keeps what no property shows, such as whether its body
  // is already compressed.
  const copy = new Response(response.body, response)

  for (const name of [...copy.headers.keys()]) copy.headers.delete(name)
  for (const [name, value] of headers) copy.headers.append(name, value)

  c.res = copy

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
