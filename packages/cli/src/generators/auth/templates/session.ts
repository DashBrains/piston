import { type GeneratedFile } from '../../writer.js'

export const session: GeneratedFile = {
  path: 'app/models/session.ts',
  content: `import { and, eq, ne } from 'drizzle-orm'

const cookieName = 'session'

export class Session extends ApplicationModel.fields({
  user: belongsTo(() => User).required(),
  token: string().required().unique().hidden(),
}) {
  static async start(user: User, cookies: Cookies): Promise<void> {
    // A restored database can reuse IDs. The cookie identifies a random token.
    const session = await Session.create({
      userId: user.id,
      token: crypto.randomUUID(),
    })

    await cookies.signed.set(cookieName, session.token, {
      expiresIn: '30 days',
    })
  }

  static async current(cookies: Cookies): Promise<Session | null> {
    const token = await cookies.signed.get(cookieName)

    return token === undefined
      ? null
      : await Session.where({ token }).include('user').first()
  }

  async end(cookies: Cookies): Promise<void> {
    await this.destroy()
    cookies.delete(cookieName)
  }

  /** Signs the user out everywhere else. */
  async endOthers(): Promise<void> {
    const { table } = Session

    await db()
      .delete(table)
      .where(and(eq(table.userId, this.userId), ne(table.id, this.id)))
  }
}
`,
}
