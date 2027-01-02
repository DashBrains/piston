import { type GeneratedFile } from '../../writer.js'

export const user: GeneratedFile = {
  path: 'app/models/user.ts',
  content: `import * as z from 'zod'

export class User extends ApplicationModel.fields({
  email: string().required().unique().check(z.email().max(254).toLowerCase()),
  password: password().required(),
}) {
  sessions = hasMany(() => Session, { onDelete: 'delete' })
}
`,
}
