import { expect, test } from 'vitest'
import {
  assertInvalid,
  assertRedirect,
  request,
} from '../../../../dist/testing/index.js'

test('a browser GET sends query fields and uses the requested host', async () => {
  const response = await request.get(
    'https://other.test/request-echo?tag=first',
    {
      tag: ['second', undefined, 0],
      'published on': new Date('2026-12-15T12:30Z'),
      active: false,
      skip: undefined,
    },
    { headers: new Headers({ 'x-label': 'fixture' }) },
  )

  expect(response).toBeInstanceOf(Response)
  expect(response.status).toBe(200)

  expect(await response.json()).toEqual({
    host: 'other.test',
    query: [
      ['tag', 'first'],
      ['tag', 'second'],
      ['tag', '0'],
      ['published on', '2026-12-15T12:30:00.000Z'],
      ['active', 'false'],
    ],
    method: 'GET',
    accept: expect.stringContaining('text/html'),
    origin: 'https://other.test',
    label: 'fixture',
  })
})

test.each(['post', 'put', 'patch', 'delete'] as const)(
  '%s sends the real method and URL-encoded form fields',
  async (method) => {
    const response = await request[method]('/request-echo', {
      title: ['One & two', ''],
      count: 0,
      publishedAt: new Date('2026-12-15T12:30Z'),
      active: true,
      skip: undefined,
    })

    expect(await response.json()).toMatchObject({
      host: 'app.test',
      origin: 'https://app.test',
      method: method.toUpperCase(),
      type: 'application/x-www-form-urlencoded;charset=UTF-8',
      body: [
        ['title', 'One & two'],
        ['title', ''],
        ['count', '0'],
        ['publishedAt', '2026-12-15T12:30:00.000Z'],
        ['active', 'true'],
      ],
    })
  },
)

test('one file makes the whole form multipart', async () => {
  const file = new File(['contents'], 'note.txt', { type: 'text/plain' })

  const response = await request.put('/request-echo', {
    document: ['caption', file],
    visible: false,
  })

  expect(await response.json()).toMatchObject({
    type: expect.stringMatching(/^multipart\/form-data; boundary=/),
    body: [
      ['document', 'caption'],
      ['document', { name: 'note.txt', type: 'text/plain', text: 'contents' }],
      ['visible', 'false'],
    ],
  })
})

test('a JSON client sends JSON and requests a JSON response', async () => {
  const payload = { title: 'First', metadata: { tags: ['a', null], count: 0 } }
  const response = await request.json.patch('/request-echo', payload)

  expect(await response.json()).toMatchObject({
    method: 'PATCH',
    accept: 'application/json',
    type: 'application/json',
    body: payload,
  })

  const read = await request.json.get('/request-echo', { title: 'First' })

  expect(await read.json()).toMatchObject({
    method: 'GET',
    accept: 'application/json',
    query: [['title', 'First']],
  })
})

test('request headers can override the browser defaults', async () => {
  const response = await request.post(
    '/posts',
    { title: 'Cross-site' },
    {
      headers: [
        ['accept', 'application/json'],
        ['origin', 'https://other.test'],
      ],
    },
  )

  expect(response.status).toBe(403)
})

test('redirects stay available and relative addresses resolve against the request URL', async () => {
  const relative = await request.get('/posts/new?case=redirect')
  assertRedirect(relative, '/posts/new')
  assertRedirect(relative, '/posts/new', 302)

  const absolute = await request.get('https://other.test/request-redirect', {
    to: 'https://other.test/request-echo?tag=first#top',
  })

  assertRedirect(absolute, '/request-echo?tag=first#top', 307)

  expect(() =>
    assertRedirect(absolute, '/request-echo?tag=second#top'),
  ).toThrow(
    'status 307 with Location "https://other.test/request-echo?tag=first#top"',
  )

  expect(() =>
    assertRedirect(absolute, '/request-echo?tag=first#top', 303),
  ).toThrow('Expected a 303 redirect to "/request-echo?tag=first#top"')

  const external = await request.get('/request-redirect', {
    to: 'https://other.test/request-echo',
  })

  expect(() => assertRedirect(external, '/request-echo')).toThrow('status 307')
  assertRedirect(external, 'https://other.test/request-echo')

  const write = await request.post('/posts', { title: 'Successful test post' })
  assertRedirect(write, '/posts/new', 303)
})

test('a redirect failure points to the test and describes a non-redirect', async () => {
  const response = await request.get('/request-echo')
  const failure = getRedirectFailure(response)
  expect(failure.message).toContain('status 200 with no Location header')

  expect(failure.stack?.split('\n')[1]).toMatch(
    /getRedirectFailure .*request_helpers_test\.ts/,
  )
})

function getRedirectFailure(response: Response): Error {
  try {
    assertRedirect(response, '/request-echo')
  } catch (error) {
    if (error instanceof Error) return error

    throw error
  }

  throw new Error('Expected the redirect check to fail.')
}

test('assertInvalid checks a real HTML form and keeps the body readable', async () => {
  const response = await request.post('/posts', { title: 'X' })

  await assertInvalid(response, 'title', 'Must have at least 3 characters')
  await assertInvalid(response, 'title')
  expect(response.bodyUsed).toBe(false)
  expect(await response.text()).toContain('aria-describedby="post_title_error"')
})

test('assertInvalid checks the JSON fields and keeps the body readable', async () => {
  const response = await request.json.post('/posts', { title: 'X' })

  await assertInvalid(response, 'title', 'Must have at least 3 characters')
  expect(response.bodyUsed).toBe(false)

  expect(await response.json()).toMatchObject({
    error: {
      code: 'invalid_input',
      fields: { title: ['Must have at least 3 characters'] },
    },
  })
})

test('assertInvalid finds an error on an item of a list', async () => {
  const response = await request.json.post('/sessions', {
    email: 'ada@example.test',
    password: 'something else',
    groups: ['staff', 'nobody'],
  })

  await assertInvalid(response, 'groups', 'Must be one of: staff, guests')
  await assertInvalid(response, 'groups.1')
  await expect(assertInvalid(response, 'group')).rejects.toThrow('groups.1')
})

test('assertInvalid follows descriptions and reads escaped text across tags', async () => {
  const response = await request.get('/request-errors')

  await assertInvalid(response, 'paint&trim', 'Choose "red" & green.')

  await expect(assertInvalid(response, 'untouched')).rejects.toThrow(
    'Fields with errors: {"paint&trim":["Choose \\"red\\" & green."]}',
  )

  await expect(assertInvalid(response, 'broken')).rejects.toThrow('status 422')
})

test('an invalid assertion lists actual errors and points to the test', async () => {
  const response = await request.json.post('/posts', { title: 'X' })

  const error = await assertInvalid(response, 'title', 'Too short').catch(
    (error: unknown) => error,
  )

  expect(error).toBeInstanceOf(Error)

  if (!(error instanceof Error)) throw new Error('Expected a failed check.')

  expect(error.message).toContain(
    'Fields with errors: {"title":["Must have at least 3 characters"]}',
  )

  expect(error.stack?.split('\n')[1]).toContain('request_helpers_test.ts')
  expect(response.bodyUsed).toBe(false)
})

test('an invalid assertion describes an unexpected page, JSON body or redirect', async () => {
  const page = await request.get('/posts/new')

  await expect(assertInvalid(page, 'title')).rejects.toThrow(
    /status 200\. Response body:\n.*post/is,
  )

  const json = await request.json.get('/missing')

  await expect(assertInvalid(json, 'title')).rejects.toThrow(
    /status 404\. Response body:\n.*route_not_found/s,
  )

  const redirect = await request.get('/posts/new?case=redirect')

  await expect(assertInvalid(redirect, 'title')).rejects.toThrow(
    'status 302 with Location "/posts/new"',
  )
})
