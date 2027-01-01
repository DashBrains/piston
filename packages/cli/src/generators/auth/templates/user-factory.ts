import { type GeneratedFile } from '../../writer.js'

export const userFactory: GeneratedFile = {
  path: 'test/factories/user_factory.ts',
  content: `export const UserFactory = factory(User, ({ index }) => ({
  email: \`user-\${index}@example.com\`,
  password: 'sample password',
}))
`,
}
