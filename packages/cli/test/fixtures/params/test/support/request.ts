import { type Params } from '@pistonjs/core'
import { env } from 'cloudflare:workers'
import { type Context, Hono } from 'hono'

class InputController extends Controller {}

interface Sent extends RequestInit {
  /** The route that answers. */
  readonly route?: string
}

/** Sends a request and returns what `read` makes of its input. */
export async function readParams<T>(
  read: (params: Params, c: Context) => T | Promise<T>,
  path = '/',
  { route = '/', ...init }: Sent = {},
): Promise<T> {
  let answer: (() => T) | undefined

  const app = new Hono<{ Bindings: Cloudflare.Env }>()

  app.all(route, async (c) => {
    const result = await read(new InputController(c).params, c)
    answer = () => result

    return c.body(null)
  })

  // Hono would answer 500 and hide the error from the test.
  app.onError((error) => {
    answer = () => {
      throw error
    }

    return new Response(null, { status: 500 })
  })

  await app.request(path, init, env)

  if (answer === undefined) throw new Error(`No route answers ${path}.`)

  return answer()
}

export function json(body: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }
}

export function form(body: string): RequestInit {
  return { method: 'POST', body: new URLSearchParams(body) }
}

export async function errorsOf(input: Promise<unknown>): Promise<unknown> {
  const error = await input.then(
    () => undefined,
    (reason: unknown) => reason,
  )

  if (!(error instanceof InvalidInput)) throw error ?? new Error('It is valid.')

  return error.errors
}
