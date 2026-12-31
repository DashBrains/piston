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

test('a multipart POST can override to PATCH and keep a file', async () => {
  const app = routes((r) => {
    r.patch('/upload', async (c) => {
      const file = (await c.req.formData()).get('file')

      return c.text(file instanceof File ? await file.text() : 'missing')
    })
  })

  const body = new FormData()
  body.set('_method', 'PATCH')
  body.set('file', new File(['data'], 'sample.txt'))

  const response = await app.request(`${origin}/upload`, {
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
