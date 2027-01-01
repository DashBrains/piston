import { decodeBase64Url, encodeBase64Url } from 'hono/utils/encode'
import { type Duration, parseDuration } from '../duration/index.js'

/**
 * What a signature is for. Each purpose has its own key, so a signed cookie is
 * never a valid token.
 */
export type SigningPurpose = 'cookie' | 'file-link' | 'token' | 'token-state'

const algorithm = { name: 'HMAC', hash: 'SHA-256' } as const
const shortestSecret = 32
const utf8 = new TextEncoder()

/** Returns only the signature, for a text that `verify()` is given again. */
export async function sign(
  env: object,
  purpose: SigningPurpose,
  text: string,
): Promise<string> {
  const key = await signingKey(currentSecret(env), purpose)

  return encode(await crypto.subtle.sign(algorithm, key, utf8.encode(text)))
}

export async function verify(
  env: object,
  purpose: SigningPurpose,
  text: string,
  signature: string,
): Promise<boolean> {
  const bytes = decodeBase64Url(signature)

  for (const secret of [currentSecret(env), ...previousSecrets(env)]) {
    const key = await signingKey(secret, purpose)

    if (await crypto.subtle.verify(algorithm, key, bytes, utf8.encode(text))) {
      return true
    }
  }

  return false
}

/**
 * Signs a value that anyone can read and nobody can change. The value must say
 * what it belongs to, such as the name of its cookie. The signature covers the
 * time after which `readSigned()` refuses it.
 */
export async function signValue(
  env: object,
  {
    purpose,
    value,
    expiresIn,
  }: {
    readonly purpose: SigningPurpose
    readonly value: string
    readonly expiresIn?: Duration | undefined
  },
): Promise<string> {
  const expiresAt =
    expiresIn === undefined
      ? null
      : Date.now() + parseDuration(expiresIn, 'expiresIn')

  const payload = encode(utf8.encode(JSON.stringify([value, expiresAt])).buffer)

  return `${payload}.${await sign(env, purpose, payload)}`
}

/** Returns the signed value, or nothing when it is false or too old. */
export async function readSigned(
  env: object,
  {
    purpose,
    signed,
  }: { readonly purpose: SigningPurpose; readonly signed: string },
): Promise<string | undefined> {
  const [, payload, signature] = /^([\w-]+)\.([\w-]{43})$/.exec(signed) ?? []

  if (payload === undefined || signature === undefined) return undefined
  if (!(await verify(env, purpose, payload, signature))) return undefined

  // Only signValue() can have written it.
  const [value, expiresAt] = JSON.parse(
    new TextDecoder().decode(decodeBase64Url(payload)),
  ) as [string, number | null]

  return expiresAt === null || Date.now() < expiresAt ? value : undefined
}

/** Cookies and links read better without the padding, which decoding ignores. */
function encode(bytes: ArrayBufferLike): string {
  return encodeBase64Url(bytes).replaceAll('=', '')
}

async function signingKey(
  secret: string,
  purpose: SigningPurpose,
): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    'raw',
    utf8.encode(secret),
    'HKDF',
    false,
    ['deriveKey'],
  )

  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(),
      info: utf8.encode(`piston ${purpose}`),
    },
    material,
    { ...algorithm, length: 256 },
    false,
    ['sign', 'verify'],
  )
}

function currentSecret(env: object): string {
  const secret = readSecret(env, 'SECRET_KEY')

  if (secret === undefined) {
    throw new Error(
      'This Worker has no SECRET_KEY, which signs cookies, tokens and links. Add SECRET_KEY: bindings.secret() to env in cloudflare.config.ts, and a random value of at least 32 characters to .dev.vars.',
    )
  }

  return secret
}

/** A replaced secret, which still proves what it signed but signs nothing new. */
function previousSecrets(env: object): string[] {
  const secret = readSecret(env, 'SECRET_KEY_PREVIOUS')

  return secret === undefined ? [] : [secret]
}

function readSecret(env: object, name: string): string | undefined {
  const secret: unknown = Reflect.get(env, name)

  if (secret === undefined || secret === '') return undefined

  if (typeof secret !== 'string' || secret.length < shortestSecret) {
    throw new Error(
      `${name} must be a random text of at least ${shortestSecret} characters.`,
    )
  }

  return secret
}
