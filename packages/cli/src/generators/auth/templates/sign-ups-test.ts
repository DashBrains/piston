import { type GeneratedFile } from '../../writer.js'

export const signUpsTest: GeneratedFile = {
  path: 'test/controllers/sign_ups_controller_test.ts',
  content: `import { expect, test } from 'vitest'

test('a visitor can sign up and keeps the destination', async () => {
  const page = await request.get(
    '/sign-up?return_to=%2Fpassword%3Ftab%3Dsecurity',
  )

  expect(page.status).toBe(200)
  expect(await page.text()).toContain(
    'href="/sign-in?return_to=%2Fpassword%3Ftab%3Dsecurity"',
  )

  const response = await request.post(
    '/sign-up?return_to=%2Fpassword%3Ftab%3Dsecurity',
    {
      email: 'Ada@Example.com',
      password: 'sample password',
    },
  )

  assertRedirect(response, '/password?tab=security', 303)
  const user = await User.where({ email: 'ada@example.com' }).first()

  if (!user) throw new Error('Sign-up did not create the user.')

  expect(await Session.where({ userId: user.id }).count()).toBe(1)
  expect(response.headers.get('set-cookie')).not.toBeNull()
})

test('the form explains a taken email and keeps the destination', async () => {
  const user = await UserFactory.create()

  const response = await request.post(
    '/sign-up?return_to=%2Fpassword%3Ftab%3Dsecurity',
    {
      email: user.email.toUpperCase(),
      password: 'sample password',
    },
  )

  await assertInvalid(response, 'email')
  expect(await response.text()).toContain(
    'href="/sign-in?return_to=%2Fpassword%3Ftab%3Dsecurity"',
  )
  expect(await Session.count()).toBe(0)
})

test.each([
  'https://evil.example/password',
  '//evil.example',
  '/\\\\evil.example',
  'javascript:alert(1)',
  'https://app.test@evil.example',
  'https://app.test//evil.example',
  '',
])('sign-up does not lead to "%s"', async (returnTo) => {
  const query = new URLSearchParams({ return_to: returnTo })
  const page = await request.get(\`/sign-up?\${query}\`)
  expect(await page.text()).toContain(
    'href="/sign-in?return_to=%2F"',
  )

  const response = await request.post(\`/sign-up?\${query}\`, {
    email: \`ada-\${crypto.randomUUID()}@example.com\`,
    password: 'sample password',
  })

  assertRedirect(response, '/', 303)
})
`,
}
