import { type ActionName } from '@pistonjs/core'
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { expect, expectTypeOf, test, vi } from 'vitest'

class InvalidInput extends Error {
  override readonly name = 'InvalidInput'
  readonly errors = { email: ['Invalid email address'] }
}

class ResponsesController extends Controller {
  page(): Promise<Response> {
    return this.render(Plain)
  }

  leave(): Response {
    return this.redirect('/posts/1')
  }

  leavePermanently(): Response {
    return this.redirect('/posts/1', 308)
  }

  created(): Response {
    return this.json({ created: true }, 201)
  }

  missingRecord(): Promise<Post> {
    return Post.find(873)
  }

  invalidRecord(): Promise<Member> {
    return Member.create({ name: 'Ada', passwordHash: 'x' })
  }

  invalidInput(): never {
    throw new InvalidInput('Private input details')
  }

  httpError(): never {
    throw new HTTPException(429, {
      res: new Response('Try again later', {
        status: 429,
        headers: { 'retry-after': '60' },
      }),
    })
  }

  unexpected(): never {
    throw new Error('Private failure details')
  }
}

function appFor(action: ActionName<ResponsesController>) {
  return routes((r) => r.root(ResponsesController, action))
}

test.each([
  ['GET', 302],
  ['HEAD', 302],
  ['POST', 303],
  ['PATCH', 303],
  ['PUT', 303],
  ['DELETE', 303],
])('%s redirects with status %i', async (method, status) => {
  const app = new Hono<{ Bindings: Cloudflare.Env }>()
  app.all('/', (c) => new ResponsesController(c).leave())

  const response = await app.request('/', { method })

  expect(response.status).toBe(status)
  expect(response.headers.get('location')).toBe('/posts/1')
  expect(await response.text()).toBe('')
})

test('a redirect can set its own status', async () => {
  const response = await appFor('leavePermanently').request('/')

  expect(response.status).toBe(308)
  expect(response.headers.get('location')).toBe('/posts/1')
})

test.each([
  ['page', 200],
  ['leave', 303],
  ['created', 201],
] as const)(
  '%s keeps action and middleware headers',
  async (action, status) => {
    const app = new Hono<{ Bindings: Cloudflare.Env }>()

    app.use('*', async (c, next) => {
      c.header('x-middleware', 'yes')
      c.header('set-cookie', 'a=1', { append: true })
      await next()
    })

    app.post('/', (c) => {
      c.header('x-action', 'yes')

      if (action === 'page')
        c.header('content-type', 'text/html; charset=utf-8')

      c.header('set-cookie', 'b=2', { append: true })

      return new ResponsesController(c)[action]()
    })

    const response = await app.request('/', { method: 'POST' })

    expect(response.status).toBe(status)
    expect(response.headers.get('x-middleware')).toBe('yes')
    expect(response.headers.get('x-action')).toBe('yes')
    expect(response.headers.getSetCookie()).toEqual(['a=1', 'b=2'])

    if (action === 'page') {
      expect(response.headers.get('content-type')).toBe(
        'text/html; charset=utf-8',
      )
    }

    if (action === 'created') {
      expect(response.headers.get('content-type')).toBe('application/json')
      expect(await response.json()).toEqual({ created: true })
    }
  },
)

test('no matching route returns a JSON 404 for an HTML request', async () => {
  const response = await appFor('page').request('/missing', {
    headers: { accept: 'text/html' },
  })

  expect(response.status).toBe(404)
  expect(response.headers.get('content-type')).toBe('application/json')

  expect(await response.json()).toEqual({
    error: { code: 'route_not_found', message: 'Not found.' },
  })
})

test('a missing record returns a JSON 404 without its model or ID', async () => {
  const response = await appFor('missingRecord').request('/')

  expect(response.status).toBe(404)

  expect(await response.json()).toEqual({
    error: { code: 'record_not_found', message: 'Not found.' },
  })
})

test.each([
  [
    'invalidRecord',
    'record_invalid',
    { passwordHash: ['Too small: expected string to have >=3 characters'] },
  ],
  ['invalidInput', 'invalid_input', { email: ['Invalid email address'] }],
] as const)(
  '%s returns a JSON 422 with field errors',
  async (action, code, fields) => {
    const response = await appFor(action).request('/')

    expect(response.status).toBe(422)

    expect(await response.json()).toEqual({
      error: {
        code,
        message: 'Some fields are not valid.',
        fields,
      },
    })
  },
)

test('a Hono HTTP exception keeps its own headers, status and body', async () => {
  const response = await appFor('httpError').request('/')

  expect(response.status).toBe(429)
  expect(response.headers.get('retry-after')).toBe('60')
  expect(await response.text()).toBe('Try again later')
})

test('an unexpected error is logged and gets a generic JSON 500', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})

  try {
    const response = await appFor('unexpected').request('/')

    expect(response.status).toBe(500)

    expect(await response.json()).toEqual({
      error: { code: 'internal_error', message: 'Internal server error.' },
    })

    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Private failure details',
      }),
    )
  } finally {
    log.mockRestore()
  }
})

test('a hidden field can be saved and queried without appearing in JSON', async () => {
  const member = await Member.create({ name: 'Ada', passwordHash: 'first' })
  await member.update({ passwordHash: 'second' })

  const [found] = await Member.where({ passwordHash: 'second' })
  expectTypeOf(found.passwordHash).toEqualTypeOf<string>()
  expect(found.passwordHash).toBe('second')
  expect(found.toJSON()).toMatchObject({ name: 'Ada' })
  expect(found.toJSON()).not.toHaveProperty('passwordHash')

  await Post.create({ title: 'First post', memberId: found.id })

  class RecordsController extends Controller {
    async index() {
      return { member: found, posts: await Post.include('member') }
    }
  }

  const app = routes((r) => r.root(RecordsController, 'index'))
  const response = await app.request('/')
  const body = await response.text()

  expect(JSON.parse(body)).toMatchObject({
    member: { name: 'Ada' },
    posts: [{ title: 'First post', member: { name: 'Ada' } }],
  })

  expect(body).not.toContain('passwordHash')
  expect(body).not.toContain('second')
})

test('a hidden field stays out of a copy of its record', async () => {
  const member = await Member.create({ name: 'Ada', passwordHash: 'first' })
  await member.update({ passwordHash: 'second' })
  await member.reload()

  expect(member.passwordHash).toBe('second')
  expect({ ...member }).not.toHaveProperty('passwordHash')
  expect({ ...member }).toMatchObject({ name: 'Ada' })
})

test('an exception keeps the headers set on the context', async () => {
  const app = routes((r) => {
    r.get('/', (c) => {
      c.header('set-cookie', 'a=1')
      throw new HTTPException(401)
    })
  })

  const response = await app.request('/')

  expect(response.status).toBe(401)
  expect(response.headers.get('set-cookie')).toBe('a=1')
})

test('an error answer drops the cache header of the page that failed', async () => {
  const app = routes((r) => {
    r.get('/', async (c) => {
      c.header('cache-control', 'public, max-age=3600')
      await Member.find(999)

      return c.text('found')
    })
  })

  const response = await app.request('/')

  expect(response.status).toBe(404)
  expect(response.headers.get('cache-control')).toBeNull()
})

test.each(['https://other.test/', '//other.test', '/\\other.test'])(
  'redirect() refuses to lead to %s',
  async (location) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    class LeavesController extends Controller {
      index() {
        return this.redirect(location)
      }
    }

    try {
      const app = routes((r) => r.root(LeavesController, 'index'))
      const response = await app.request('/')

      expect(response.status).toBe(500)
      expect(response.headers.get('location')).toBeNull()

      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('only leads to pages of this site'),
        }),
      )
    } finally {
      log.mockRestore()
    }
  },
)
