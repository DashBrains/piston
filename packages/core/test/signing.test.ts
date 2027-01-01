import { afterEach, expect, it, vi } from 'vitest'
import { readSigned, sign, signValue, verify } from '../src/signing/index.js'

const secret = 'a test secret with more than 32 characters'
const env = { SECRET_KEY: secret }
const nextSecret = 'another secret with more than 32 characters'

afterEach(() => {
  vi.useRealTimers()
})

it('reads back what it signed, in any alphabet', async () => {
  const signed = await signValue(env, { purpose: 'cookie', value: 'théâtre ✓' })

  expect(signed).toMatch(/^[\w-]+\.[\w-]+$/)

  await expect(
    readSigned(env, { purpose: 'cookie', signed: signed }),
  ).resolves.toBe('théâtre ✓')
})

it('refuses a changed value, another purpose and a text that is not signed', async () => {
  const signed = await signValue(env, { purpose: 'token', value: 'user 1' })
  const other = await signValue(env, { purpose: 'token', value: 'user 2' })
  const [payload = ''] = other.split('.')
  const [, signature = ''] = signed.split('.')

  for (const forged of [
    `${payload}.${signature}`,
    `${signed}=`,
    `${signed}.`,
    signed.slice(0, -1),
    payload,
    '',
    '.',
    'é.é',
  ]) {
    await expect(
      readSigned(env, { purpose: 'token', signed: forged }),
    ).resolves.toBeUndefined()
  }

  await expect(
    readSigned(env, { purpose: 'cookie', signed: signed }),
  ).resolves.toBeUndefined()
})

it('refuses a value from the moment it expires', async () => {
  vi.useFakeTimers({ now: 1000 })

  const signed = await signValue(env, {
    purpose: 'token',
    value: 'user 1',
    expiresIn: '1 second',
  })

  vi.setSystemTime(1999)

  await expect(
    readSigned(env, { purpose: 'token', signed: signed }),
  ).resolves.toBe('user 1')

  vi.setSystemTime(2000)

  await expect(
    readSigned(env, { purpose: 'token', signed: signed }),
  ).resolves.toBeUndefined()
})

it('still reads what the previous secret signed after a replacement', async () => {
  const signed = await signValue(env, { purpose: 'cookie', value: 'kept' })
  const replaced = { SECRET_KEY: nextSecret, SECRET_KEY_PREVIOUS: secret }
  const next = await signValue(replaced, { purpose: 'cookie', value: 'new' })

  await expect(
    readSigned(replaced, { purpose: 'cookie', signed }),
  ).resolves.toBe('kept')

  const finished = { SECRET_KEY: nextSecret, SECRET_KEY_PREVIOUS: '' }

  await expect(
    readSigned(finished, { purpose: 'cookie', signed: next }),
  ).resolves.toBe('new')

  await expect(
    readSigned(finished, { purpose: 'cookie', signed }),
  ).resolves.toBeUndefined()
})

it('signs a text that is not sent along, under the current or previous secret', async () => {
  const signature = await sign(env, 'token-state', '4821')
  const replaced = { SECRET_KEY: nextSecret, SECRET_KEY_PREVIOUS: secret }

  expect(await verify(env, 'token-state', '4821', signature)).toBe(true)
  expect(await verify(replaced, 'token-state', '4821', signature)).toBe(true)
  expect(await verify(env, 'token-state', '4822', signature)).toBe(false)
  expect(await verify(env, 'token', '4821', signature)).toBe(false)
})

it('names a secret that is missing or short', async () => {
  const value = { purpose: 'cookie', value: 'a' } as const

  await expect(signValue({}, value)).rejects.toThrow(
    'This Worker has no SECRET_KEY',
  )

  // A Worker without a secret treats any other text as not signed.
  await expect(
    readSigned({}, { purpose: 'cookie', signed: 'anything' }),
  ).resolves.toBeUndefined()

  await expect(
    readSigned({}, { purpose: 'cookie', signed: `a.${'a'.repeat(43)}` }),
  ).rejects.toThrow('This Worker has no SECRET_KEY')

  await expect(signValue({ SECRET_KEY: 'short' }, value)).rejects.toThrow(
    'SECRET_KEY must be a random text of at least 32 characters.',
  )
})
