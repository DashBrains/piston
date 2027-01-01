import { env, withEnv } from 'cloudflare:workers'
import { afterEach, expect, it, vi } from 'vitest'
import { readSigned, signValue } from '../src/signing/index.js'

const secret = 'a test secret with more than 32 characters'
const nextSecret = 'another secret with more than 32 characters'

afterEach(() => {
  vi.useRealTimers()
})

it('reads back what it signed, in any alphabet', async () => {
  const signed = await signValue('cookie', 'théâtre ✓')

  expect(signed).toMatch(/^[\w-]+\.[\w-]+$/)
  await expect(readSigned('cookie', signed)).resolves.toBe('théâtre ✓')
})

it('refuses a changed value, another purpose and a text that is not signed', async () => {
  const signed = await signValue('token', 'user 1')
  const other = await signValue('token', 'user 2')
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
    await expect(readSigned('token', forged)).resolves.toBeUndefined()
  }

  await expect(readSigned('cookie', signed)).resolves.toBeUndefined()
})

it('refuses a value from the moment it expires', async () => {
  vi.useFakeTimers({ now: 1000 })
  const signed = await signValue('token', 'user 1', 2000)

  vi.setSystemTime(1999)
  await expect(readSigned('token', signed)).resolves.toBe('user 1')

  vi.setSystemTime(2000)
  await expect(readSigned('token', signed)).resolves.toBeUndefined()
})

it('still reads what the previous secret signed after a replacement', async () => {
  const signed = await signValue('cookie', 'kept')

  const replaced = {
    ...env,
    SECRET_KEY: nextSecret,
    SECRET_KEY_PREVIOUS: secret,
  }

  await withEnv(replaced, async () => {
    await expect(readSigned('cookie', signed)).resolves.toBe('kept')

    const next = await signValue('cookie', 'new')

    await withEnv({ ...replaced, SECRET_KEY_PREVIOUS: '' }, async () => {
      await expect(readSigned('cookie', next)).resolves.toBe('new')
      await expect(readSigned('cookie', signed)).resolves.toBeUndefined()
    })
  })
})

it('names a secret that is missing or short', async () => {
  await withEnv({}, async () => {
    await expect(signValue('cookie', 'value')).rejects.toThrow(
      'This Worker has no SECRET_KEY',
    )

    await expect(readSigned('cookie', 'value')).rejects.toThrow(
      'This Worker has no SECRET_KEY',
    )
  })

  await withEnv({ SECRET_KEY: 'short' }, async () => {
    await expect(signValue('cookie', 'value')).rejects.toThrow(
      'SECRET_KEY must be a random text of at least 32 characters.',
    )
  })
})
