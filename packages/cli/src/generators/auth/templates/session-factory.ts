import { type GeneratedFile } from '../../writer.js'

export const sessionFactory: GeneratedFile = {
  path: 'test/factories/session_factory.ts',
  content: `export const SessionFactory = factory(Session, async ({ values }) => ({
  userId: values.userId ?? (await UserFactory.create()).id,
  token: crypto.randomUUID(),
}))
`,
}
