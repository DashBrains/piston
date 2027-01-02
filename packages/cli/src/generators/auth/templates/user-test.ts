import { type GeneratedFile } from '../../writer.js'

export const userTest: GeneratedFile = {
  path: 'test/models/user_test.ts',
  content: `import { expect, test } from 'vitest'

test('the user saves a lowercase email and a hidden password', async () => {
  const user = await UserFactory.create({ email: 'Ada@Example.com' })

  expect(user.email).toBe('ada@example.com')
  expect(await user.password.matches('sample password')).toBe(true)
  expect(user.toJSON()).not.toHaveProperty('password')
})

test('the user refuses an email that is too long', async () => {
  const email = \`ada@\${'example.'.repeat(40)}com\`

  await expect(UserFactory.create({ email })).rejects.toThrow(RecordInvalid)
})
`,
}
