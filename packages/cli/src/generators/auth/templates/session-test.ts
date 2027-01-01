import { type GeneratedFile } from '../../writer.js'

export const sessionTest: GeneratedFile = {
  path: 'test/models/session_test.ts',
  content: `import { expect, test } from 'vitest'

test('deleting a user deletes their sessions', async () => {
  const user = await UserFactory.create()
  const session = await SessionFactory.create({ userId: user.id })

  expect(session.toJSON()).not.toHaveProperty('token')
  await user.destroy()
  expect(await Session.count()).toBe(0)
})
`,
}
