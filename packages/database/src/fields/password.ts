import { scrypt, timingSafeEqual } from 'node:crypto'

interface Cost {
  readonly ln: number
  readonly r: number
  readonly p: number
}

type State = { readonly plain: string } | { readonly stored: string }

const states = new WeakMap<Password, State>()
const productionCost: Cost = { ln: 14, r: 8, p: 5 }
const testCost: Cost = { ln: 8, r: 8, p: 1 }
const testMarker = Symbol.for('piston.test.passwords')

const encoding =
  /^\$scrypt\$ln=([1-9]\d*),r=([1-9]\d*),p=([1-9]\d*)\$([a-f0-9]{32})\$([a-f0-9]{64})$/

/** A password that can be checked without exposing its text or stored hash. */
export class Password {
  async matches(candidate: string): Promise<boolean> {
    return matchesHash(storedText(this), candidate)
  }

  toString(): string {
    return '[Password]'
  }

  toJSON(): undefined {
    return undefined
  }
}

export function pendingPassword(plain: string): Password {
  const password = new Password()
  states.set(password, { plain })

  return password
}

export function savedPassword(stored: string): Password {
  const password = new Password()
  states.set(password, { stored })

  return password
}

export function pendingText(password: Password): string | undefined {
  const state = states.get(password)

  return state !== undefined && 'plain' in state ? state.plain : undefined
}

export function storedText(password: Password): string {
  const state = states.get(password)

  if (state === undefined || !('stored' in state)) {
    throw new Error('The password is pending. Save it through the model.')
  }

  return state.stored
}

export async function preparePassword(value: unknown): Promise<unknown> {
  const password = value as Password
  const plain = pendingText(password)

  if (plain === undefined) return password

  const { ln, r, p } = currentCost()
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const key = await derive(plain, salt, { ln, r, p })

  return savedPassword(
    `$scrypt$ln=${ln},r=${r},p=${p}$${hex(salt)}$${hex(key)}`,
  )
}

/** A missing password still costs a hash at the current write settings. */
export function matchesPassword(
  password: Password | undefined,
  candidate: string,
): Promise<boolean> {
  return matchesHash(password && storedText(password), candidate)
}

async function matchesHash(
  stored: string | undefined,
  candidate: string,
): Promise<boolean> {
  const [, ln, r, p, salt, hash] = encoding.exec(stored ?? '') ?? []

  if (salt === undefined || hash === undefined) {
    await derive(candidate, new Uint8Array(16), currentCost())

    return false
  }

  const key = await derive(candidate, bytes(salt), {
    ln: Number(ln),
    r: Number(r),
    p: Number(p),
  })

  return timingSafeEqual(key, bytes(hash))
}

function currentCost(): Cost {
  // Only the generated setup that imports cloudflare:test sets this marker.
  return Reflect.get(globalThis, testMarker) === true
    ? testCost
    : productionCost
}

function derive(
  text: string,
  salt: Uint8Array,
  { ln, r, p }: Cost,
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    scrypt(
      text.normalize('NFKC'),
      salt,
      32,
      { N: 2 ** ln, r, p },
      (error, key) => {
        if (error === null) resolve(key)
        else reject(error)
      },
    )
  })
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  )
}

function bytes(hex: string): Uint8Array {
  return Uint8Array.from(hex.matchAll(/../g), ([pair]) =>
    Number.parseInt(pair, 16),
  )
}
