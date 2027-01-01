import * as nodeCrypto from 'node:crypto'
import { inspect } from 'node:util'
import { Controller, InvalidInput } from '@pistonjs/core'
import { Hono } from 'hono'
import { beforeEach, expect, test, vi } from 'vitest'
import { Model, password, string } from '../src/index.js'
import { d1 } from './d1.js'
import { createTables } from './support/tables.js'

vi.mock('node:crypto', async (load) => {
  const crypto = await load<typeof nodeCrypto>()

  return { ...crypto, scrypt: vi.fn(crypto.scrypt) }
})

const { scrypt } = nodeCrypto

class Account extends Model.fields({
  email: string().required().unique(),
  password: password().required(),
}) {}

class Guest extends Model.fields({ email: string(), secret: password() }) {}

class LimitedAccount extends Model.fields({
  secret: password().required().min(10).max(14),
}) {}

const email = 'member@example.test'
const plain = '  fullwidth Ａ '

beforeEach(async () => {
  vi.clearAllMocks()
  await createTables({ Account, Guest, LimitedAccount })
})

test('hashes a pending password once and verifies normalized text with its stored cost', async () => {
  const account = new Account({ email, password: plain })

  await expect(account.password.matches(plain)).rejects.toThrow(
    'The password is pending. Save it through the model.',
  )

  await account.save()

  const saved = await stored(account.id)
  expect(saved).toMatch(/^\$scrypt\$ln=14,r=8,p=5\$[a-f0-9]{32}\$[a-f0-9]{64}$/)
  expect(scrypt).toHaveBeenCalledTimes(1)

  await account.save()
  await account.update({ email: 'changed@example.test' })
  expect(await stored(account.id)).toBe(saved)
  expect(scrypt).toHaveBeenCalledTimes(1)

  const loaded = await Account.find(account.id)
  await expect(loaded.password.matches('  fullwidth A ')).resolves.toBe(true)
  await expect(loaded.password.matches(plain.trim())).resolves.toBe(false)
  await expect(loaded.password.matches('wrong password')).resolves.toBe(false)

  // A new assignment of the same text still gets a fresh salt.
  await account.update({ password: plain })
  expect(await stored(account.id)).not.toBe(saved)
  expect(scrypt).toHaveBeenCalledTimes(5)
})

test('keeps pending and stored passwords out of record and value representations', async () => {
  const record = new Account({ email, password: plain })
  const pending = record.password
  await record.save()
  const hash = await stored(record.id)

  for (const value of [pending, record.password]) {
    expect(String(value)).toBe('[Password]')
    expect(JSON.stringify(value)).toBeUndefined()
    expect({ ...value }).toEqual({})
    const logged = inspect(value, { showHidden: true, getters: true })
    expect(logged).toBe('Password {}')
  }

  expect(record.toJSON()).not.toHaveProperty('password')
  expect({ ...record }).not.toHaveProperty('password')
  expect(JSON.stringify(record)).not.toContain('password')
  const logged = inspect(record, { showHidden: true, getters: true })
  expect(logged).not.toContain(plain)
  expect(logged).not.toContain(hash)
})

test('verifies a stored cost independently of the current write cost', async () => {
  const account = await Account.create({ email, password: plain })
  const salt = '0123456789abcdef0123456789abcdef'

  const bytes = Uint8Array.from(salt.matchAll(/../g), ([pair]) =>
    Number.parseInt(pair, 16),
  )

  const key = await new Promise<Uint8Array>((resolve, reject) => {
    scrypt(
      plain.normalize('NFKC'),
      bytes,
      32,
      { N: 2 ** 9, r: 4, p: 2 },
      (error, key) => {
        if (error === null) resolve(key)
        else reject(error)
      },
    )
  })

  const hash = Array.from(key, (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')

  await d1
    .prepare('update accounts set password = ? where id = ?')
    .bind(`$scrypt$ln=9,r=4,p=2$${salt}$${hash}`, account.id)
    .run()

  vi.clearAllMocks()

  const loaded = await Account.find(account.id)
  await expect(loaded.password.matches(plain)).resolves.toBe(true)

  expect(scrypt).toHaveBeenCalledExactlyOnceWith(
    plain.normalize('NFKC'),
    bytes,
    32,
    { N: 2 ** 9, r: 4, p: 2 },
    expect.any(Function),
  )
})

test('validates pending inputs and keeps failed input out of errors', async () => {
  await expect(
    Account.create({ email, password: 'short' }),
  ).rejects.toMatchObject({
    errors: { password: ['Must have at least 8 characters'] },
  })

  await expect(
    Account.create({ email, password: 'x'.repeat(129) }),
  ).rejects.toMatchObject({
    errors: { password: ['Must have at most 128 characters'] },
  })

  await expect(
    Account.create({ email, password: null as never }),
  ).rejects.toMatchObject({
    errors: { password: ['Required'] },
  })

  await expect(
    Account.create({ email, password: 123 as never }),
  ).rejects.toMatchObject({
    errors: { password: ['Must be text'] },
  })

  await expect(
    LimitedAccount.create({ secret: 'ninechars' }),
  ).rejects.toMatchObject({
    errors: { secret: ['Must have at least 10 characters'] },
    message:
      'LimitedAccount is invalid. secret: Must have at least 10 characters.',
  })

  expect(scrypt).not.toHaveBeenCalled()
  await expect(Account.count()).resolves.toBe(0)
})

test('authenticates with exactly one hash for correct, wrong, absent and null passwords', async () => {
  const account = await Account.create({ email, password: plain })
  await Guest.create({ email })
  vi.clearAllMocks()

  await expect(
    Account.authenticateBy({ email, password: plain }),
  ).resolves.toMatchObject({ id: account.id })

  expect(scrypt).toHaveBeenCalledTimes(1)

  await expect(
    Account.authenticateBy({ email, password: 'wrong password' }),
  ).resolves.toBeNull()

  expect(scrypt).toHaveBeenCalledTimes(2)

  await expect(
    Account.authenticateBy({ email: 'absent@example.test', password: plain }),
  ).resolves.toBeNull()

  expect(scrypt).toHaveBeenCalledTimes(3)

  await expect(
    Guest.authenticateBy({ email, secret: plain }),
  ).resolves.toBeNull()

  expect(scrypt).toHaveBeenCalledTimes(4)

  await expect(
    Account.authenticateBy({ password: plain } as never),
  ).rejects.toThrow('at least one other field')

  expect(scrypt).toHaveBeenCalledTimes(4)
  expect(Model).not.toHaveProperty('authenticateBy')
})

test('keeps the saved password when an edit form sends a blank one', async () => {
  class PasswordController extends Controller {}

  const account = await Account.create({ email, password: plain })
  const guest = await Guest.create({ email, secret: plain })
  const app = new Hono<{ Bindings: Cloudflare.Env }>()

  app.post('/', async (context) => {
    const { params } = new PasswordController(context)
    await account.update(await params.permit(account, 'email', 'password'))
    await guest.update(await params.permit(guest, 'email', 'secret'))

    return context.body(null, 204)
  })

  const response = await app.request('/', {
    method: 'POST',
    body: new URLSearchParams({
      email: 'new@example.test',
      password: '',
      secret: '',
    }),
  })

  expect(response.status).toBe(204)

  const [savedAccount, savedGuest] = [
    await Account.find(account.id),
    await Guest.find(guest.id),
  ]

  expect(savedAccount.email).toBe('new@example.test')
  expect(await savedAccount.password.matches(plain)).toBe(true)
  expect(await savedGuest.secret?.matches(plain)).toBe(true)

  await savedGuest.update({ secret: null })
  expect((await Guest.find(guest.id)).secret).toBeNull()
})

test('permits the original text and never shows a password field of another name', async () => {
  class PasswordController extends Controller {}

  const app = new Hono<{ Bindings: Cloudflare.Env }>()

  app.post('/', async (context) => {
    const controller = new PasswordController(context)
    const result = await controller.params.permit(LimitedAccount, 'secret')
    const form = controller.form(LimitedAccount)

    expect(result.secret).toBe(plain)

    expect(form.input('secret')).toMatchObject({
      type: 'password',
      required: true,
    })

    expect(form.input('secret')).not.toHaveProperty('value')
    expect(form.textarea('secret').children).toBeUndefined()

    return context.body(null, 204)
  })

  app.onError((error, context) => {
    if (!(error instanceof InvalidInput)) throw error

    return context.json(error.errors, 422)
  })

  const send = (secret: string): Promise<Response> | Response =>
    app.request('/', { method: 'POST', body: new URLSearchParams({ secret }) })

  expect((await send(plain)).status).toBe(204)

  const blank = await send('')
  expect(await blank.json()).toEqual({ secret: ['Required'] })

  const tooLong = await send('x'.repeat(15))
  expect(tooLong.status).toBe(422)

  expect(await tooLong.json()).toEqual({
    secret: ['Must have at most 14 characters'],
  })
})

async function stored(id: number): Promise<string> {
  const value = await d1
    .prepare('select password from accounts where id = ?')
    .bind(id)
    .first<string>('password')

  if (value === null) throw new Error('The test account has no password.')

  return value
}
