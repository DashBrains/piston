import { exports } from 'cloudflare:workers'
import { expect, test, vi } from 'vitest'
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

test('a field cannot take the name of a method', () => {
  expect(() => ApplicationForm.fields({ toString: z.string() })).toThrow(
    'already uses that name',
  )

  class Collision extends ApplicationForm.fields({ total: z.number() }) {
    // @ts-expect-error The field is a number.
    total(): number {
      return 1
    }
  }

  expect(() => new Collision({ total: 1 })).toThrow('already uses that name')
})

test('an action gives its own error to a form, and other errors stay errors', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})

  const send = (email: string) =>
    exports.default.fetch('https://app.test/sessions', {
      method: 'POST',
      headers: { accept: 'text/html' },
      body: new URLSearchParams({ email, password: 'long enough' }),
    })

  const wrong = await send('ada@unknown.test')
  const page = await wrong.text()

  expect(wrong.status).toBe(422)
  expect(page).toContain('Wrong email or password.</p>')
  expect(page).toContain('value="ada@unknown.test"')
  expect(log).not.toHaveBeenCalled()

  expect((await send('ada@crash.test')).status).toBe(500)
  expect(log).toHaveBeenCalledOnce()
  log.mockRestore()
})

test.each([
  ['an error that the action throws', 'locked.test', 'This account is locked.'],
  ['a save that the form asked for', 'refused.test', 'Must be an email'],
])('the form shows %s', async (_, domain, message) => {
  const response = await exports.default.fetch('https://app.test/sessions', {
    method: 'POST',
    headers: { accept: 'text/html' },
    body: new URLSearchParams({
      email: `ada@${domain}`,
      password: 'long enough',
    }),
  })

  const page = await response.text()

  expect(response.status).toBe(422)
  expect(page).toContain(message)
  expect(page).toContain(`value="ada@${domain}"`)
})
