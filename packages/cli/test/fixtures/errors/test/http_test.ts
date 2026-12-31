import { HTTPException } from 'hono/http-exception'
import { expect, test } from 'vitest'
import { browser, request } from './request.js'

test('a Hono exception without a response preserves the old body or renders a page', async () => {
  const json = await request('/http')
  const html = await request('/http', { headers: browser })
  const empty = await request('/http-empty', { headers: browser })

  expect(json.status).toBe(401)
  expect(await json.text()).toBe('Sign in again.')
  expect(html.status).toBe(401)
  expect(html.headers.get('x-exception-context')).toBe('kept')

  expect(await html.text()).toContain(
    'Application error 401</h1><p>Sign in again.</p>',
  )

  expect(empty.status).toBe(418)
  expect(await empty.text()).toContain('I&#39;m a teapot.')
})

test.each([
  [browser, 429],
  [{ accept: 'application/json' }, 503],
] as const)(
  'an exception with a response preserves its headers and body (%j)',
  async (headers, status) => {
    const response = await request('/http-custom', { headers })

    expect(response.status).toBe(status)
    expect(await response.text()).toBe('Try again later.')
    expect(response.headers.get('retry-after')).toBe('60')
    expect(response.headers.get('x-exception-context')).toBe('kept')

    expect(response.headers.getSetCookie()).toEqual([
      'context=1',
      'exception=2',
    ])

    expect(response.headers.get('cache-control')).toBeNull()
    expect(response.headers.get('vary')).toBe('Origin, Accept-Encoding, Accept')

    if (status === 429) expect(response.statusText).toBe('Retry later')
  },
)

test('a route with no application controller uses a built-in page', async () => {
  const app = routes((r) => {
    r.get('/', () => {
      throw new HTTPException(401)
    })
  })

  const response = await app.request('/', { headers: browser })

  expect(response.status).toBe(401)
  expect(await response.text()).toContain('Unauthorized.')
})
