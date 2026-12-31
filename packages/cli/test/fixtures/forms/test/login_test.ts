import { exports } from 'cloudflare:workers'
import { expect, test } from 'vitest'
import * as z from 'zod'

test('a login form keeps submitted fields and never redisplays the password', async () => {
  const response = await exports.default.fetch('https://app.test/sessions', {
    method: 'POST',
    headers: { accept: 'text/html' },
    body: new URLSearchParams([
      ['email', 'ada@example.test'],
      ['accountURL', 'https://example.test'],
      ['password', 'SECRET'],
      ['role', 'admin'],
      ['groups', 'staff'],
      ['groups', 'guests'],
    ]),
  })

  expect(response.status).toBe(422)

  const html = await response.text()

  expect(html).toContain(
    'name="email" required="" type="email" value="ada@example.test"',
  )

  expect(html).toContain(
    'name="accountURL" type="url" value="https://example.test"',
  )

  expect(html).toContain(
    'name="password" required="" aria-invalid="true" aria-describedby="login_form_password_error" type="password"/>',
  )

  expect(html).toContain('name="attachment" type="file"/>')
  expect(html).toContain('name="remember" type="checkbox" value="true"/>')
  expect(html).toContain('value="admin" selected=""')
  expect(html).toContain('value="staff" selected=""')
  expect(html).toContain('value="guests" selected=""')
  expect(html).not.toContain('SECRET')
})

test('an object refinement gives a base error and a successful call returns the form subclass', async () => {
  const email = 'ada@example.test'

  const send = (password: string) =>
    exports.default.fetch('https://app.test/sessions', {
      method: 'POST',
      headers: { accept: 'text/html' },
      body: new URLSearchParams({ email, password }),
    })

  const invalid = await send(email)
  expect(invalid.status).toBe(422)

  expect(await invalid.text()).toContain(
    '<p id="login_form_base_error">Use a different password.</p>',
  )

  const valid = await send('something else')
  expect(await valid.json()).toEqual({ domain: 'example.test', remember: true })
})

test('a field cannot override an inherited method', () => {
  class Collision extends ApplicationForm.fields({ toString: z.string() }) {}

  expect(() => new Collision({ toString: 'value' })).toThrow(
    'already uses that name',
  )
})
