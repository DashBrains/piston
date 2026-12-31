import { siteOrigin } from './request.js'

const redirectStatuses: ReadonlySet<number> = new Set([301, 302, 303, 307, 308])

/** Checks that the response redirects to the expected address. */
export function assertRedirect(
  response: Response,
  path: string,
  status?: number,
): void {
  const location = response.headers.get('location')
  const base = response.url || siteOrigin
  const actual = location ? URL.parse(location, base) : null
  const expected = URL.parse(path, base)
  const redirected = redirectStatuses.has(response.status) && actual !== null

  if (
    redirected &&
    actual.href === expected?.href &&
    (status === undefined || status === response.status)
  ) {
    return
  }

  const wanted = status === undefined ? 'a redirect' : `a ${status} redirect`

  const received =
    location === null
      ? 'no Location header'
      : `Location ${JSON.stringify(location)}`

  const error = new Error(
    `Expected ${wanted} to ${JSON.stringify(path)}, but received status ${response.status} with ${received}.`,
  )

  Error.captureStackTrace(error, assertRedirect)
  throw error
}
