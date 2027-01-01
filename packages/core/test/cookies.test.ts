import { html } from 'hono/html'
import { afterEach, expect, test, vi } from 'vitest'
import { cookieHeader } from '../src/cookies/index.js'
import { type Duration } from '../src/duration/index.js'
import { ApplicationError, Controller, routes } from '../src/index.js'
import { signValue } from '../src/signing/index.js'

const env = { SECRET_KEY: 'a test secret with more than 32 characters' }

/** Runs one action of a new controller and returns its response. */
async function run(
  action: (controller: Controller) => unknown,
  { url = 'https://app.test/', cookie = '', bindings = env as object } = {},
): Promise<Response> {
  class TestController extends Controller {
    act() {
      return action(this)
    }
  }

  const app = routes((r) => r.get('/', TestController, 'act'))

  return app.request(url, { headers: { cookie } }, bindings)
}

async function sentCookies(
  action: (controller: Controller) => unknown,
  url?: string,
): Promise<string[]> {
  const response = await run(action, { ...(url !== undefined && { url }) })

  return response.headers.getSetCookie()
}

function pair(header = ''): string {
  return header.split(';')[0] ?? ''
}

afterEach(() => {
  vi.useRealTimers()
})

test('writes cookies with safe defaults, and Secure only over https', async () => {
  const set = ({ cookies }: Controller) => cookies.set('theme', 'dark')

  expect(await sentCookies(set)).toEqual([
    'theme=dark; Path=/; HttpOnly; Secure; SameSite=Lax',
  ])

  expect(await sentCookies(set, 'http://localhost/')).toEqual([
    'theme=dark; Path=/; HttpOnly; SameSite=Lax',
  ])

  expect(
    await sentCookies(({ cookies }) =>
      cookies.set('theme', 'été', {
        expiresIn: '30 days',
        path: '/app',
        domain: 'app.test',
        sameSite: 'Strict',
        httpOnly: false,
        secure: false,
      }),
    ),
  ).toEqual([
    'theme=%C3%A9t%C3%A9; Max-Age=2592000; Domain=app.test; Path=/app; SameSite=Strict',
  ])
})

test('deletes a cookie at its path and domain', async () => {
  expect(
    await sentCookies(({ cookies }) => {
      cookies.delete('theme')
      cookies.delete('theme', { path: '/app', domain: 'app.test' })
    }),
  ).toEqual([
    'theme=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax',
    'theme=; Max-Age=0; Domain=app.test; Path=/app; HttpOnly; Secure; SameSite=Lax',
  ])
})

test('reads what the browser sent, and then what this request changed', async () => {
  const response = await run(
    async ({ cookies }) => {
      const seen = [cookies.get('theme'), cookies.get('missing')]
      cookies.set('theme', 'dark')
      seen.push(cookies.get('theme'))
      cookies.delete('theme')
      seen.push(cookies.get('theme'))
      await cookies.signed.set('session', '12')
      seen.push(await cookies.signed.get('session'))
      cookies.delete('session')
      seen.push(await cookies.signed.get('session'))

      return seen.map((value) => value ?? null)
    },
    { cookie: 'theme=%C3%A9t%C3%A9' },
  )

  expect(await response.json()).toEqual(['été', null, 'dark', null, '12', null])
})

test('reads a signed cookie only under its own name and until it expires', async () => {
  vi.useFakeTimers({ now: 1000 })

  const [session, forever] = await sentCookies(async ({ cookies }) => {
    await cookies.signed.set('session', 'a=b; été', { expiresIn: '10 seconds' })
    await cookies.signed.set('forever', 'kept')
  })

  expect(session).toContain('; Max-Age=10; ')
  expect(forever).not.toContain('Max-Age')

  const read = async (name: string, cookie: string) => {
    const response = await run(
      async ({ cookies }) => [(await cookies.signed.get(name)) ?? null],
      { cookie },
    )

    return ((await response.json()) as [string | null])[0]
  }

  const token = await signValue(env, {
    purpose: 'token',
    value: 'session=12',
  })

  vi.setSystemTime(10_999)
  expect(await read('session', pair(session))).toBe('a=b; été')

  expect(
    await read('admin', pair(session).replace('session=', 'admin=')),
  ).toBeNull()

  expect(await read('session', `${pair(session)}x`)).toBeNull()
  expect(await read('session', 'session=12')).toBeNull()
  expect(await read('session', `session=${token}`)).toBeNull()

  // A browser that ignores Max-Age changes nothing.
  vi.setSystemTime(11_000)
  expect(await read('session', pair(session))).toBeNull()
  expect(await read('forever', pair(forever))).toBe('kept')
})

test('reads a signed cookie only on its own host or under its domain', async () => {
  const [host, domain] = await sentCookies(async ({ cookies }) => {
    await cookies.signed.set('host', '12')
    await cookies.signed.set('domain', '12', { domain: 'App.test' })
  })

  const cookie = `${pair(host)}; ${pair(domain)}`

  const read = async (url: string) => {
    const response = await run(
      async ({ cookies }) => [
        (await cookies.signed.get('host')) ?? null,
        (await cookies.signed.get('domain')) ?? null,
      ],
      { url, cookie },
    )

    return response.json()
  }

  expect(await read('https://app.test/')).toEqual(['12', '12'])
  expect(await read('https://shop.app.test/')).toEqual([null, '12'])
  expect(await read('https://other.test/')).toEqual([null, null])
  expect(await read('https://notapp.test/')).toEqual([null, null])
})

test('names the missing SECRET_KEY, and needs none to find no cookie', async () => {
  const answer = async (
    action: (controller: Controller) => Promise<unknown>,
    cookie = '',
  ) => {
    const response = await run(
      async (controller) => {
        try {
          return [(await action(controller)) ?? null]
        } catch (error) {
          return [String(error)]
        }
      },
      { bindings: {}, cookie },
    )

    return ((await response.json()) as [string | null])[0]
  }

  const read = ({ cookies }: Controller) => cookies.signed.get('session')
  const missing = 'This Worker has no SECRET_KEY'

  expect(await answer(read)).toBeNull()
  expect(await answer(read, `session=a.${'a'.repeat(43)}`)).toContain(missing)

  expect(
    await answer(({ cookies }) => cookies.signed.set('session', '12')),
  ).toContain(missing)
})

test('refuses a cookie that browsers would drop, and sends nothing', async () => {
  const room = 4096 - 'big=; Path=/; HttpOnly; Secure; SameSite=Lax'.length

  const [full = ''] = await sentCookies(({ cookies }) =>
    cookies.set('big', 'a'.repeat(room)),
  )

  expect(full).toHaveLength(4096)

  for (const [action, message] of [
    [
      ({ cookies }: Controller) => cookies.set('big', 'a'.repeat(room + 1)),
      'The cookie big has 4097 bytes, and browsers keep only 4096.',
    ],
    [
      ({ cookies }: Controller) => cookies.signed.set('big', 'a'.repeat(3050)),
      'browsers keep only 4096',
    ],
    [
      ({ cookies }: Controller) =>
        cookies.set('big', '1', { expiresIn: 'forever' as Duration }),
      'expiresIn must be a whole number',
    ],
  ] as const) {
    const response = await run(async (controller) => {
      try {
        return await action(controller)
      } catch (error) {
        return { error: String(error), kept: controller.cookies.get('big') }
      }
    })

    expect(response.headers.getSetCookie()).toEqual([])

    expect(await response.json()).toEqual({
      error: expect.stringContaining(message),
    })
  }
})

test('sends cookies once with every kind of answer', async () => {
  const answers: Readonly<Record<string, (controller: Controller) => unknown>> =
    {
      render: (controller) =>
        controller.render(() => html`<p>Hello</p>` as never),
      redirect: (controller) => controller.redirect('/next'),
      json: (controller) => controller.json({ ok: true }),
      text: (controller) => controller.c.text('Hello'),
      data: () => ({ ok: true }),
      empty: () => undefined,
      response: () => new Response('Hello'),
      readOnlyResponse: () => Response.redirect('https://other.test/'),
      file: () => ({
        '~response': () => Promise.resolve(new Response('bytes')),
      }),
    }

  for (const [name, answer] of Object.entries(answers)) {
    const cookies = await sentCookies((controller) => {
      controller.cookies.set('seen', '1')

      return answer(controller)
    })

    expect(cookies, name).toEqual([
      'seen=1; Path=/; HttpOnly; Secure; SameSite=Lax',
    ])
  }
})

test('sends cookies in order with a hook that answers and with a rescued error', async () => {
  class Forbidden extends ApplicationError {
    static override readonly status = 403
  }

  class StrictController extends Controller {
    static override before = [
      [
        ({ cookies }: Controller) => {
          cookies.set('step', 'hook')

          return new Response('Stopped', { headers: { 'set-cookie': 'own=1' } })
        },
        { only: ['stopped'] },
      ],
    ] as const

    stopped() {
      return 'Not reached'
    }

    failed() {
      this.cookies.set('step', 'one')
      this.cookies.set('step', 'two')
      throw new Forbidden('Not allowed.')
    }

    override rescue(error: unknown) {
      this.cookies.set('step', 'one')

      return super.rescue(error)
    }
  }

  const app = routes((r) => {
    r.get('/stopped', StrictController, 'stopped')
    r.get('/failed', StrictController, 'failed')
  })

  const cookiesOf = async (path: string) =>
    (await app.request(path)).headers.getSetCookie().map(pair)

  expect(await cookiesOf('/stopped')).toEqual(['step=hook', 'own=1'])

  // The browser keeps the last one.
  expect(await cookiesOf('/failed')).toEqual([
    'step=one',
    'step=two',
    'step=one',
  ])
})

test('cookieHeader builds a request cookie header and propagates errors', async () => {
  const header = await cookieHeader(
    'https://app.test',
    env,
    async (cookies) => {
      cookies.set('theme', 'dark')
      cookies.set('theme', 'light')
      cookies.set('note', 'a=b; été')
      cookies.set('empty', '')
      cookies.set('removed', '1')
      cookies.delete('removed')
      cookies.delete('never_set')
      await cookies.signed.set('session', 'user-7', { expiresIn: '1 day' })
    },
  )

  const response = await run(
    async ({ cookies }) => ({
      theme: cookies.get('theme') ?? null,
      note: cookies.get('note') ?? null,
      empty: cookies.get('empty') ?? null,
      removed: cookies.get('removed') ?? null,
      session: (await cookies.signed.get('session')) ?? null,
    }),
    { cookie: header },
  )

  expect(await response.json()).toEqual({
    theme: 'light',
    note: 'a=b; été',
    empty: '',
    removed: null,
    session: 'user-7',
  })

  expect(await cookieHeader('https://app.test', env, () => {})).toBe('')

  await expect(
    cookieHeader('https://app.test', env, () => {
      throw new Error('boom')
    }),
  ).rejects.toThrow('boom')
})
