import { type TestClient } from '@pistonjs/cli/testing'
import { beforeEach, expect, test } from 'vitest'

function signIn(user: string, theme = 'dark'): Promise<TestClient> {
  return request.withCookies(async (cookies) => {
    await cookies.signed.set('session', user, { expiresIn: '1 day' })
    cookies.set('theme', theme)
    cookies.set('note', 'a=b; été')
    cookies.set('empty', '')
    cookies.set('deleted', 'gone')
    cookies.delete('deleted')
  })
}

let browser: TestClient

beforeEach(async () => {
  browser = await signIn('ada')
})

test('withCookies sends signed and plain cookies on every method, forms, files and JSON', async () => {
  const expectedCookies = {
    session: 'ada',
    theme: 'dark',
    deleted: null,
    extra: null,
    note: 'a=b; été',
    empty: '',
  }

  expect(await (await browser.get('/echo', { q: 'hi' })).json()).toMatchObject({
    method: 'GET',
    query: 'hi',
    cookies: expectedCookies,
  })

  for (const method of ['post', 'put', 'patch', 'delete'] as const) {
    const response = await browser[method]('/echo', { title: method })

    expect(await response.json()).toMatchObject({
      method: method.toUpperCase(),
      body: { title: method },
      cookies: expectedCookies,
    })
  }

  const file = sampleFile('text/plain', 'note.txt')

  const upload = await browser.post('/echo', { title: 'with file', file })

  expect(await upload.json()).toMatchObject({
    method: 'POST',
    body: {
      title: 'with file',
      file: { name: 'note.txt', type: 'text/plain', text: expect.any(String) },
    },
    cookies: expectedCookies,
  })

  expect(
    await (await browser.json.get('/echo', { q: 'api' })).json(),
  ).toMatchObject({
    method: 'GET',
    accept: 'application/json',
    query: 'api',
    cookies: expectedCookies,
  })

  for (const method of ['post', 'put', 'patch', 'delete'] as const) {
    const response = await browser.json[method]('/echo', { kind: method })

    expect(await response.json()).toMatchObject({
      method: method.toUpperCase(),
      accept: 'application/json',
      body: { kind: method },
      cookies: expectedCookies,
    })
  }

  // Signed cookies bind to https://app.test.
  expect(
    await (await browser.get('https://app.test/echo')).json(),
  ).toMatchObject({ cookies: expectedCookies })

  expect(
    await (await browser.get('https://other.test/echo')).json(),
  ).toMatchObject({
    cookies: { ...expectedCookies, session: null },
  })
})

test('withCookies merges an extra cookie header and keeps clients and request separate', async () => {
  const alice = await signIn('alice', 'dark')

  const bob = await request.withCookies((cookies) => {
    cookies.set('theme', 'light')
  })

  expect(
    await (
      await alice.get('/echo', undefined, {
        headers: { cookie: 'extra=1' },
      })
    ).json(),
  ).toMatchObject({
    cookies: { session: 'alice', theme: 'dark', extra: '1', deleted: null },
  })

  expect(
    await (
      await alice.get('/echo', undefined, {
        headers: { cookie: 'theme=override; extra=2' },
      })
    ).json(),
  ).toMatchObject({
    cookies: { session: 'alice', theme: 'override', extra: '2' },
  })

  expect(await (await bob.get('/echo')).json()).toMatchObject({
    cookies: { session: null, theme: 'light', deleted: null, extra: null },
  })

  expect(await (await alice.get('/echo')).json()).toMatchObject({
    cookies: { session: 'alice', theme: 'dark', deleted: null, extra: null },
  })

  expect(await (await request.get('/echo')).json()).toMatchObject({
    cookies: { session: null, theme: null, deleted: null, extra: null },
  })
})
