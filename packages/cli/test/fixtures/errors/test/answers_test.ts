import { afterEach, expect, test, vi } from 'vitest'
import { browser, request } from './request.js'

afterEach(() => vi.restoreAllMocks())

test('an autoloaded application error keeps its class name, status and public message', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})

  const response = await request('/plan/starter', {
    headers: { accept: '*/*' },
  })

  expect(new PlanLimitReached('starter').name).toBe('PlanLimitReached')
  expect(response.status).toBe(402)
  expect(response.headers.get('content-type')).toBe('application/json')

  expect(await response.json()).toEqual({
    error: { code: 'plan_limit_reached', message: 'The starter plan is full.' },
  })

  expect(log).not.toHaveBeenCalled()
})

test('a subclass can change the status again and a server error is logged', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const response = await request('/billing')

  expect(response.status).toBe(503)

  expect(await response.json()).toEqual({
    error: {
      code: 'billing_unavailable',
      message: 'The billing plan is full.',
    },
  })

  expect(log).toHaveBeenCalledExactlyOnceWith(expect.any(BillingUnavailable))
})

test.each(['/plan/starter', '/hook', '/view'])(
  '%s uses its own controller rescue',
  async (path) => {
    const response = await request(path, { headers: browser })

    expect(response.status).toBe(402)
    expect(response.headers.get('x-action-hook')).toBe('ran')
    expect(response.headers.get('x-account-rescue')).toBe('ran')
    expect(response.headers.get('x-rescue')).toBe('application')
    const page = await response.text()
    expect(page).toContain('<main id="application">')
    expect(page).toContain('Application error 402')
  },
)

test('a second controller replaces both the error page and the layout', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const response = await request('/billing', { headers: browser })

  expect(response.status).toBe(503)
  const page = await response.text()
  expect(page).toContain('Billing error 503')
  expect(page).not.toContain('id="application"')
})

test('a controller can redirect one error and pass the others on', async () => {
  const response = await request('/plan/redirect', { redirect: 'manual' })

  expect(response.status).toBe(302)
  expect(response.headers.get('location')).toBe('/billing')
  expect(response.headers.get('cache-control')).toBeNull()
  expect(response.headers.get('vary')).toBe('Origin, Accept')
})

test.each(['/middleware', '/handler', '/missing'])(
  '%s goes through the application rescue without hooks',
  async (path) => {
    const response = await request(path)

    expect(response.status).toBe(path === '/missing' ? 404 : 402)
    expect(response.headers.get('x-rescue')).toBe('application')
    expect(response.headers.get('x-action-hook')).toBeNull()
    expect(response.headers.get('x-account-rescue')).toBeNull()
  },
)

test('the application rescue can handle an unknown address', async () => {
  const response = await request('/moved', { redirect: 'manual' })

  expect(response.status).toBe(302)
  expect(response.headers.get('location')).toBe('/')
})

test('the default missing route has the existing JSON body and a HEAD has no body', async () => {
  const response = await request('/missing')
  const head = await request('/missing', { method: 'HEAD', headers: browser })

  expect(response.status).toBe(404)

  expect(await response.json()).toEqual({
    error: { code: 'route_not_found', message: 'Not found.' },
  })

  expect(head.status).toBe(404)
  expect(head.headers.get('content-type')).toContain('text/html')
  expect(head.headers.get('vary')).toBe('Origin, Accept')
  expect(await head.text()).toBe('')
})

test('the cross-site form block goes through the application rescue', async () => {
  const response = await request('/account', {
    method: 'POST',
    body: new URLSearchParams(),
    headers: { ...browser, origin: 'https://other.test' },
  })

  expect(response.status).toBe(403)
  expect(await response.text()).toBe('Forbidden')
  expect(response.headers.get('x-rescue')).toBe('application')
  expect(response.headers.get('x-action-hook')).toBeNull()
})

test('a failed rescue is logged with the error it handled and returns the built-in 500 page', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const response = await request('/bad-rescue', { headers: browser })

  expect(response.status).toBe(500)
  const page = await response.text()
  expect(page).toContain('Internal server error.')
  expect(page).not.toContain('id="application"')
  expect(page).not.toContain('Rescue failed.')

  expect(log.mock.calls).toEqual([
    [expect.objectContaining({ message: 'Break rescue.' })],
    [expect.objectContaining({ message: 'Rescue failed.' })],
  ])
})

test('the headers of a rescue win over those of the request, and both send cookies', async () => {
  const response = await request('/plan/cookies')

  expect(response.status).toBe(402)
  expect(await response.text()).toBe('Upgrade first.')
  expect(response.headers.get('x-account-rescue')).toBe('replaced')
  expect(response.headers.get('x-rescue')).toBeNull()
  expect(response.headers.getSetCookie()).toEqual(['context=1', 'rescue=2'])
})

test('an error after the answer does not keep what described that answer', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const response = await request('/late-failure', { headers: browser })

  expect(response.status).toBe(500)
  expect(await response.text()).toContain('Application error 500')
  expect(response.headers.get('content-type')).toContain('text/html')
  expect(response.headers.get('x-middleware')).toBe('kept')
  expect(response.headers.get('etag')).toBeNull()
  expect(response.headers.get('content-encoding')).toBeNull()
  expect(response.headers.get('content-disposition')).toBeNull()
})

test('a rescue sets headers in an application without middleware', async () => {
  class ApplicationController extends Controller {
    override rescue(): Response {
      this.c.header('x-rescue', 'application')

      return new Response('Blocked', { status: 403 })
    }
  }

  class HomeController extends ApplicationController {
    index(): void {}
  }

  const app = routes((r) => {
    r.root(HomeController, 'index')
  })

  const response = await app.request('/missing', { method: 'DELETE' })

  expect(response.status).toBe(403)
  expect(response.headers.get('x-rescue')).toBe('application')
})

test.each([
  ['/thrown-value', 'A thrown value.'],
  // Hono wraps what is not an error and keeps it as the cause.
  ['/handler-value', expect.objectContaining({ cause: 42 })],
])(
  '%s logs the original thrown value and responds with 500',
  async (path, value) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await request(path)

    expect(response.status).toBe(500)

    expect(await response.json()).toEqual({
      error: { code: 'internal_error', message: 'Internal server error.' },
    })

    expect(log).toHaveBeenCalledExactlyOnceWith(value)
  },
)

test('the built-in page escapes the public message and does not use the layout', async () => {
  const response = await request('/plain', { headers: browser })

  expect(response.status).toBe(422)
  const page = await response.text()
  expect(page).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  expect(page).not.toContain('<script>')
  expect(page).not.toContain('id="application"')
})

test.each([
  ['layout', 'Error layout failed.'],
  ['page', 'Error page failed.'],
])(
  'a failed %s logs the failure and keeps the original status',
  async (kind, message) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await request(`/broken-${kind}`, { headers: browser })

    expect(response.status).toBe(402)
    const page = await response.text()
    expect(page).toContain(`The ${kind} plan is full.`)
    expect(page).not.toContain('id="application"')

    expect(log).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message }),
    )
  },
)

test('validation errors retain their JSON fields and show the public message on a page', async () => {
  const json = await request('/invalid')
  const html = await request('/invalid', { headers: browser })

  expect(json.status).toBe(422)

  expect(await json.json()).toEqual({
    error: {
      code: 'invalid_input',
      message: 'Some fields are not valid.',
      fields: { email: ['Enter an email address.'] },
    },
  })

  expect(html.status).toBe(422)
  expect(await html.text()).toContain('Some fields are not valid.')
})

test('named database errors use their public answers without a database package', async () => {
  class RecordHasChildren extends Error {
    override name = 'RecordHasChildren'
  }
  class RecordInvalid extends Error {
    override name = 'RecordInvalid'
    readonly errors = { title: ['Enter a title.'] }
  }

  const app = routes((r) => {
    r.get('/children', () => {
      throw new RecordHasChildren('Private record data.')
    })

    r.get('/invalid', () => {
      throw new RecordInvalid('Private record data.')
    })
  })

  const children = await app.request('/children')
  const invalid = await app.request('/invalid', { headers: browser })

  expect(children.status).toBe(409)

  expect(await children.json()).toEqual({
    error: {
      code: 'record_has_children',
      message: 'Other records still depend on this one.',
    },
  })

  expect(invalid.status).toBe(422)
  expect(await invalid.text()).toContain('Some fields are not valid.')
})

test('the test Worker keeps private crash details out of its HTML', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const response = await request('/crash', { headers: browser })

  expect(response.status).toBe(500)
  const page = await response.text()
  expect(page).toContain('Application error 500')
  expect(page).not.toContain('Private')
})
