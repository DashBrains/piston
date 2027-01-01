import { env } from 'cloudflare:workers'
import { expect, test } from 'vitest'
import { type PasswordObject } from './password-object.js'

const { PASSWORD_OBJECT: objects } = env as {
  PASSWORD_OBJECT: DurableObjectNamespace<PasswordObject>
}

test('checks passwords in Durable Object transactions and binds tokens to the object ID', async () => {
  const alpha = objects.get(objects.newUniqueId())
  const beta = objects.get(objects.newUniqueId())
  const email = 'member@example.test'
  const password = 'first password'
  const changed = 'changed password'

  const first = await alpha.create(email, password)
  const second = await beta.create(email, password)
  expect(first.id).toBe(second.id)

  await expect(alpha.authenticate(email, password)).resolves.toBe(first.id)
  await expect(alpha.findToken(first.token)).resolves.toBe(first.id)
  await expect(beta.findToken(first.unguardedToken)).resolves.toBeNull()
  await expect(alpha.findToken(second.unguardedToken)).resolves.toBeNull()

  await alpha.change(first.id, changed, true)
  await expect(alpha.authenticate(email, changed)).resolves.toBeNull()
  await expect(alpha.findToken(first.token)).resolves.toBe(first.id)

  await alpha.change(first.id, changed, false)
  await expect(alpha.authenticate(email, changed)).resolves.toBe(first.id)
  await expect(alpha.findToken(first.token)).resolves.toBeNull()
})
