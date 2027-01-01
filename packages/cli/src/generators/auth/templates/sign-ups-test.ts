import { type GeneratedFile } from '../../writer.js'

export const signUpsTest: GeneratedFile = {
  path: 'test/controllers/sign_ups_controller_test.ts',
  content: `import { expect, test } from 'vitest'

test('a visitor can sign up and gets a session', async () => {
  expect((await request.get('/sign-up')).status).toBe(200)

  const response = await request.post('/sign-up', {
    email: 'Ada@Example.com',
    password: 'sample password',
  })

  assertRedirect(response, '/', 303)
  const user = await User.where({ email: 'ada@example.com' }).first()

  if (!user) throw new Error('Sign-up did not create the user.')

  expect(await Session.where({ userId: user.id }).count()).toBe(1)
  expect(response.headers.get('set-cookie')).not.toBeNull()
})

test('the form explains a taken email', async () => {
  const user = await UserFactory.create()

  const response = await request.post('/sign-up', {
    email: user.email.toUpperCase(),
    password: 'sample password',
  })

  await assertInvalid(response, 'email')
  expect(await Session.count()).toBe(0)
})
`,
}
