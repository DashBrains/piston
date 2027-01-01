import { html } from 'hono/html'
import { expect, test } from 'vitest'
import { Controller, routes } from '../src/index.js'
import { routesOf } from '../src/routing/index.js'

const defaults = {
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'SAMEORIGIN',
  'x-permitted-cross-domain-policies': 'none',
  'x-xss-protection': '0',
}

function expectHeaders(
  response: Response,
  expected: Readonly<Record<string, string>> = {},
): void {
  const { headers } = response

  expect(Object.fromEntries(headers)).toMatchObject({
    ...defaults,
    ...expected,
  })

  expect(headers.has('strict-transport-security')).toBe(false)
  expect(headers.has('cross-origin-opener-policy')).toBe(false)
  expect(headers.has('cross-origin-resource-policy')).toBe(false)
}

class PagesController extends Controller {
  show() {
    return this.render(() => html`<p>Hello</p>` as never)
  }

  fail() {
    throw new Error('broken')
  }

  strict() {
    this.c.header('x-frame-options', 'DENY')

    return { ok: true }
  }

  ownResponse() {
    return new Response('ok', { headers: { 'X-Frame-Options': 'DENY' } })
  }
}

test('adds safe headers to pages, errors, missing pages and refused posts', async () => {
  const app = routes((r) => {
    r.get('/', PagesController, 'show')
    r.get('/fail', PagesController, 'fail')
  })

  const refused = await app.request('/', {
    method: 'POST',
    headers: {
      origin: 'https://other.test',
      'content-type': 'application/x-www-form-urlencoded',
    },
  })

  expect(refused.status).toBe(403)
  expectHeaders(refused)
  expectHeaders(await app.request('/'))
  expectHeaders(await app.request('/fail'))
  expectHeaders(await app.request('/missing'))
  expect(routesOf(app)).toMatchObject([{ path: '/' }, { path: '/fail' }])
})

test('keeps the headers that the application chose', async () => {
  const app = routes((r) => {
    r.use('/strict', async (c, next) => {
      await next()
      c.header('referrer-policy', 'no-referrer')
    })

    r.get('/strict', PagesController, 'strict')
    r.get('/own', PagesController, 'ownResponse')
  })

  expectHeaders(await app.request('/strict'), {
    'referrer-policy': 'no-referrer',
    'x-frame-options': 'DENY',
  })

  expectHeaders(await app.request('/own'), { 'x-frame-options': 'DENY' })
})

test('adds them to a response with read-only headers and to a WebSocket', async () => {
  const app = routes((r) => {
    r.get('/old', () => Response.redirect('https://app.test/new', 301))
    r.get('/proxy', () => fetch('data:text/plain,Hello'))

    r.get('/live', () => {
      const { 0: client, 1: server } = new WebSocketPair()
      server.accept()
      server.close(1000)

      return new Response(null, { status: 101, webSocket: client })
    })
  })

  const moved = await app.request('/old')
  expect(moved.status).toBe(301)
  expectHeaders(moved, { location: 'https://app.test/new' })

  const proxied = await app.request('/proxy')
  expect(await proxied.text()).toBe('Hello')
  expectHeaders(proxied)

  const live = await app.request('/live')
  expect(live.status).toBe(101)
  expectHeaders(live)
  live.webSocket?.accept()
  live.webSocket?.close(1000)
})
