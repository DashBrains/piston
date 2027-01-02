import { type GeneratedFile } from '../../writer.js'

export const sessionsTest: GeneratedFile = {
  path: 'test/controllers/sessions_controller_test.ts',
  content: `import { expect, test } from 'vitest'
import { signIn } from '../support/sign_in.js'

test('a signed-out browser is sent to sign-in with its destination', async () => {
  const response = await request.get('/password', { from: 'settings' })

  assertRedirect(
    response,
    '/sign-in?return_to=%2Fpassword%3Ffrom%3Dsettings',
    302,
  )

  const update = await request.patch('/password')
  assertRedirect(update, '/sign-in', 303)

  const json = await request.json.get('/password')
  expect(json.status).toBe(401)
  expect(await json.json()).toMatchObject({ error: { code: 'not_signed_in' } })
})

test('sign-in accepts a different email case and keeps the destination', async () => {
  const user = await UserFactory.create()

  const page = await request.get(
    '/sign-in?return_to=%2Fpassword%3Ftab%3Dsecurity',
  )

  expect(await page.text()).toContain('<form method="post">')

  const response = await request.post(
    '/sign-in?return_to=%2Fpassword%3Ftab%3Dsecurity',
    {
      email: user.email.toUpperCase(),
      password: 'sample password',
    },
  )

  assertRedirect(response, '/password?tab=security', 303)
  const cookie = response.headers.get('set-cookie')?.split(';')[0]

  if (!cookie) throw new Error('Sign-in did not set a cookie.')

  expect(
    (await request.get('/password', {}, { headers: { cookie } })).status,
  ).toBe(200)
})

test.each([
  'https://evil.example/password',
  '//evil.example',
  '/\\\\evil.example',
  'javascript:alert(1)',
  'https://app.test@evil.example',
  'https://app.test//evil.example',
  '',
])('sign-in does not lead to "%s"', async (returnTo) => {
  const user = await UserFactory.create()
  const query = new URLSearchParams({ return_to: returnTo })

  const response = await request.post(\`/sign-in?\${query}\`, {
    email: user.email,
    password: 'sample password',
  })

  assertRedirect(response, '/', 303)
})

test.each(['known', 'unknown'])(
  'a wrong password shows the same error for %s emails',
  async (account) => {
    const user = await UserFactory.create()
    const email = account === 'known' ? user.email : 'unknown@example.com'

    const response = await request.post('/sign-in', {
      email,
      password: 'wrong',
    })

    expect(response.status).toBe(422)
    const page = await response.text()
    expect(page).toContain('The email or password is wrong.')
    expect(page).toContain(\`value="\${email}"\`)
    expect(page).not.toContain('value="wrong"')
    expect(await Session.count()).toBe(0)
  },
)

test('signing in again replaces the session of this browser', async () => {
  const user = await UserFactory.create()
  const browser = await signIn(user)

  await browser.post('/sign-in', {
    email: user.email,
    password: 'sample password',
  })

  expect(await Session.count()).toBe(1)
  expect((await browser.json.get('/password')).status).toBe(401)
})

test('sign-out deletes the session and the old cookie stops working', async () => {
  const browser = await signIn(await UserFactory.create())
  const response = await browser.post('/sign-out', { _method: 'DELETE' })

  assertRedirect(response, '/sign-in', 303)
  expect(response.headers.get('set-cookie')).toContain('Max-Age=0')
  expect(await Session.count()).toBe(0)

  assertRedirect(
    await browser.get('/password'),
    '/sign-in?return_to=%2Fpassword',
    302,
  )
})

test('the eleventh attempt from the same address is refused', async () => {
  const input = { email: 'unknown@example.com', password: 'wrong' }
  const headers = { 'cf-connecting-ip': '192.0.2.1' }

  for (let attempt = 0; attempt < 10; attempt++) {
    expect((await request.post('/sign-in', input, { headers })).status).toBe(
      422,
    )
  }

  expect((await request.post('/sign-in', input, { headers })).status).toBe(429)
})
`,
}
