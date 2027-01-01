import { type GeneratedFile } from '../../writer.js'

export const passwordsTest: GeneratedFile = {
  path: 'test/controllers/passwords_controller_test.ts',
  content: `import { expect, test } from 'vitest'
import { signIn } from '../support/sign_in.js'

test('changing the password replaces every session of this user', async () => {
  const user = await UserFactory.create()
  const browser = await signIn(user)
  const otherBrowser = await signIn(user)
  const anotherUser = await signIn(await UserFactory.create())

  const response = await browser.patch('/password', {
    currentPassword: 'sample password',
    password: 'a new password',
  })

  assertRedirect(response, '/', 303)

  expect(await (await user.reload()).password.matches('a new password')).toBe(
    true,
  )

  expect(await Session.where({ userId: user.id }).count()).toBe(1)
  expect((await browser.json.get('/password')).status).toBe(401)

  const cookie = response.headers.get('set-cookie')?.split(';')[0] ?? ''

  expect(
    (await request.get('/password', {}, { headers: { cookie } })).status,
  ).toBe(200)

  expect((await anotherUser.get('/password')).status).toBe(200)
  expect((await otherBrowser.json.get('/password')).status).toBe(401)
})

test('the form explains a wrong current password', async () => {
  const browser = await signIn(await UserFactory.create())

  const response = await browser.patch('/password', {
    currentPassword: 'wrong',
    password: 'a new password',
  })

  await assertInvalid(
    response,
    'currentPassword',
    'The current password is wrong.',
  )
})

test('the model checks the new password', async () => {
  const browser = await signIn(await UserFactory.create())

  const response = await browser.patch('/password', {
    currentPassword: 'sample password',
    password: 'short',
  })

  await assertInvalid(response, 'password')
  expect(await Session.count()).toBe(1)
})
`,
}
