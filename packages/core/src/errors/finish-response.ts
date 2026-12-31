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
  const headers = new Headers(c.res.headers)
  const vary = [headers.get('vary'), response.headers.get('vary'), 'Accept']

  const cookies = new Set([
    ...headers.getSetCookie(),
    ...response.headers.getSetCookie(),
  ])

  headers.delete('content-type')

  for (const [name, value] of response.headers) headers.set(name, value)

  headers.delete('set-cookie')
  for (const cookie of cookies) headers.append('set-cookie', cookie)

  headers.delete('cache-control')
  headers.set('vary', combineVary(vary))

  // Hono lets the old headers win over those of a new response, except when
  // there is no old response.
  c.res = undefined

  c.res = new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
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
