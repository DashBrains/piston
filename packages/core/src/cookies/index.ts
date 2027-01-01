import { type Context, Hono } from 'hono'
import { deleteCookie, generateCookie, getCookie, setCookie } from 'hono/cookie'
import { type Duration, parseDuration } from '../duration/index.js'
import { readSigned, signValue } from '../signing/index.js'

/** Browsers can drop a longer cookie without telling anyone. */
const longestCookie = 4096
const utf8 = new TextEncoder()

interface CookieScope {
  readonly path?: string
  readonly domain?: string
}

interface CookieOptions extends CookieScope {
  /** Without it, the cookie ends with the browser session. */
  readonly expiresIn?: Duration
  readonly sameSite?: 'Lax' | 'Strict' | 'None'
  readonly httpOnly?: boolean
  readonly secure?: boolean
}

/** The cookies of one request, with what this request changed. */
export class Cookies {
  readonly signed: SignedCookies
  readonly #c: Context
  readonly #changed = new Map<string, string | undefined>()

  constructor(c: Context) {
    this.#c = c
    this.signed = new SignedCookies(this, c)
  }

  get(name: string): string | undefined {
    return this.#changed.has(name)
      ? this.#changed.get(name)
      : getCookie(this.#c, name)
  }

  set(
    name: string,
    value: string,
    { expiresIn, ...options }: CookieOptions = {},
  ): void {
    const settings = {
      ...this.#defaults(),
      ...options,
      ...(expiresIn !== undefined && {
        maxAge: parseDuration(expiresIn, 'expiresIn') / 1000,
      }),
    }

    const size = utf8.encode(generateCookie(name, value, settings)).byteLength

    if (size > longestCookie) {
      throw new RangeError(
        `The cookie ${name} has ${size} bytes, and browsers keep only ${longestCookie}. Save the data in a model and its ID in the cookie.`,
      )
    }

    setCookie(this.#c, name, value, settings)
    this.#changed.set(name, value)
  }

  /** A cookie with a path or domain of its own needs the same ones here. */
  delete(name: string, scope: CookieScope = {}): void {
    deleteCookie(this.#c, name, { ...this.#defaults(), ...scope })
    this.#changed.set(name, undefined)
  }

  #defaults() {
    return {
      path: '/',
      httpOnly: true,
      sameSite: 'Lax',
      secure: new URL(this.#c.req.url).protocol === 'https:',
    } as const
  }
}

/** Cookies that a visitor can read but not change. */
class SignedCookies {
  readonly #cookies: Cookies
  readonly #c: Context

  constructor(cookies: Cookies, c: Context) {
    this.#cookies = cookies
    this.#c = c
  }

  /** Returns nothing for a cookie that is missing, changed or too old. */
  async get(name: string): Promise<string | undefined> {
    const signed = this.#cookies.get(name)

    if (signed === undefined) return undefined

    const text = await readSigned(this.#c.env, { purpose: 'cookie', signed })

    if (text === undefined) return undefined

    // Only set() can have written it.
    const [signedName, host, value] = JSON.parse(text) as [
      string,
      string,
      string,
    ]

    return signedName === name && covers(host, this.#hostname())
      ? value
      : undefined
  }

  /**
   * The signature covers the name and the host, so a cookie works only under
   * its own name and where a browser would send it. One Worker can serve many
   * hosts.
   */
  async set(
    name: string,
    value: string,
    options: CookieOptions = {},
  ): Promise<void> {
    const { domain, expiresIn } = options

    const host =
      domain === undefined
        ? this.#hostname()
        : `.${domain.replace(/^\./, '').toLowerCase()}`

    const signed = await signValue(this.#c.env, {
      purpose: 'cookie',
      value: JSON.stringify([name, host, value]),
      expiresIn,
    })

    this.#cookies.set(name, signed, options)
  }

  #hostname(): string {
    return new URL(this.#c.req.url).hostname
  }
}

/** A host that starts with a dot is a domain with everything under it. */
function covers(host: string, hostname: string): boolean {
  return host.startsWith('.')
    ? `.${hostname}`.endsWith(host)
    : hostname === host
}

/** What a browser sends to `url` after `write` set its cookies, for tests. */
export async function cookieHeader(
  url: string,
  env: object,
  write: (cookies: Cookies) => unknown,
): Promise<string> {
  const app = new Hono()
  const sent = new Map<string, string>()

  app.get('*', async (c) => {
    await write(new Cookies(c))

    return c.body(null)
  })

  app.onError((error) => {
    throw error
  })

  const response = await app.request(url, undefined, env)

  for (const cookie of response.headers.getSetCookie()) {
    const [pair = '', ...attributes] = cookie.split('; ')
    const name = pair.slice(0, pair.indexOf('='))

    // A later cookie replaces an earlier one, and a deletion has no lifetime.
    if (attributes.includes('Max-Age=0')) sent.delete(name)
    else sent.set(name, pair)
  }

  return [...sent.values()].join('; ')
}
