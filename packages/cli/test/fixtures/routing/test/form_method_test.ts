import { exports } from 'cloudflare:workers'
import { expect, test } from 'vitest'

const origin = 'https://app.test'

function formRequest(
  method: string,
  override: string,
  body = new URLSearchParams(),
  from = origin,
): RequestInit {
  body.set('_method', override)

  return { method, body, headers: { origin: from } }
}

test.each(['PATCH', 'PUT'])(
  'a POST form runs %s and keeps duplicate fields',
  async (method) => {
    const init = formRequest(
      'POST',
      method,
      new URLSearchParams([
        ['title', 'one'],
        ['title', 'two'],
      ]),
    )

    const response = await exports.default.fetch(`${origin}/posts/5`, init)

    expect(await response.json()).toEqual({ method, titles: ['one', 'two'] })
  },
)

test('a multipart form names its method in the query string', async () => {
  const app = routes((r) => {
    r.patch('/upload', async (c) => {
      const file = (await c.req.formData()).get('file')

      return c.text(file instanceof File ? await file.text() : 'missing')
    })
  })

  const body = new FormData()
  body.set('file', new File(['data'], 'sample.txt'))

  const response = await app.request(`${origin}/upload?_method=PATCH`, {
    method: 'POST',
    body,
    headers: { origin },
  })

  expect(await response.text()).toBe('data')
})

test('a POST form can override to DELETE', async () => {
  const response = await exports.default.fetch(
    `${origin}/posts/5`,
    formRequest('POST', 'DELETE'),
  )

  expect(response.status).toBe(204)
})

test.each(['GET', 'HEAD', 'OPTIONS', 'POST', 'BLAH', 'patch', ''])(
  'a POST form with _method=%s still runs POST',
  async (override) => {
    const response = await exports.default.fetch(
      `${origin}/method`,
      formRequest('POST', override),
    )

    expect(await response.text()).toBe('POST')
  },
)

test.each(['PUT', 'PATCH', 'DELETE'])(
  'form data cannot override %s',
  async (method) => {
    const response = await exports.default.fetch(
      `${origin}/method`,
      formRequest(method, 'PATCH' === method ? 'PUT' : 'PATCH'),
    )

    expect(await response.text()).toBe(method)
  },
)

test('an override in JSON or the query string leaves the method alone', async () => {
  const response = await exports.default.fetch(
    `${origin}/method?_method=DELETE`,
    {
      method: 'POST',
      body: JSON.stringify({ _method: 'PATCH' }),
      headers: { 'content-type': 'application/json' },
    },
  )

  expect(await response.text()).toBe('POST')

  expect(
    await (
      await exports.default.fetch(`${origin}/method?_method=DELETE`)
    ).text(),
  ).toBe('GET')
})

test.each(['', 'PATCH', 'PUT', 'DELETE', 'GET'])(
  'CSRF blocks a cross-site POST form with _method=%s',
  async (override) => {
    const response = await exports.default.fetch(
      `${origin}/method`,
      formRequest(
        'POST',
        override,
        new URLSearchParams(),
        'https://other.test',
      ),
    )

    expect(response.status).toBe(403)
  },
)

test('a multipart form reaches the action before its body is read', async () => {
  let chunks = 0

  const app = routes((r) => {
    r.post('/upload', (c) => c.text(String(chunks)))
  })

  const body = new ReadableStream({
    pull(controller) {
      chunks += 1
      controller.enqueue(new Uint8Array(1024))

      if (chunks === 100) controller.close()
    },
  })

  const response = await app.request(`${origin}/upload`, {
    method: 'POST',
    body,
    headers: { origin, 'content-type': 'multipart/form-data; boundary=x' },
  })

  expect(Number(await response.text())).toBeLessThan(5)
})

test('a program without browser headers can post a form', async () => {
  const response = await exports.default.fetch(`${origin}/method`, {
    method: 'POST',
    body: new URLSearchParams({ event: 'paid' }),
  })

  expect(await response.text()).toBe('POST')
})

test.each([
  ['origin', 'null'],
  ['sec-fetch-site', 'cross-site'],
  ['sec-fetch-site', 'same-site'],
])('a form post with %s: %s is blocked', async (name, value) => {
  const response = await exports.default.fetch(`${origin}/method`, {
    method: 'POST',
    body: new URLSearchParams(),
    headers: { [name]: value },
  })

  expect(response.status).toBe(403)
})

test.each(['PATCH', 'PUT'])(
  'a POST form runs %s on a scoped resource',
  async (method) => {
    const response = await exports.default.fetch(
      `${origin}/admin/acme/products/5`,
      formRequest('POST', method),
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('x-admin-store')).toBe('acme')

    expect(await response.json()).toEqual({
      store: 'acme',
      id: '5',
      method,
    })
  },
)

test('a POST form overrides to DELETE on a scoped resource and runs scoped middleware once', async () => {
  class ScopedProductsController extends AdminProductsController {}

  let runs = 0

  const app = routes((r) => {
    r.scope('/admin/:store', (r) => {
      r.use(async (_c, next) => {
        runs += 1
        await next()
      })

      r.resources(ScopedProductsController, { path: 'products' })
    })
  })

  const deleted = await app.request(
    `${origin}/admin/acme/products/5`,
    formRequest('POST', 'DELETE'),
  )

  expect(deleted.status).toBe(204)
  expect(runs).toBe(1)

  const body = new FormData()
  body.set('title', 'Updated')

  const patched = await app.request(
    `${origin}/admin/acme/products/5?_method=PATCH`,
    { method: 'POST', body, headers: { origin } },
  )

  expect(patched.status).toBe(200)

  expect(await patched.json()).toEqual({
    store: 'acme',
    id: '5',
    method: 'PATCH',
  })

  expect(runs).toBe(2)
})
