import { type GeneratedFile } from '../../writer.js'

export const session: GeneratedFile = {
  path: 'app/models/session.ts',
  content: `import { eq } from 'drizzle-orm'

const cookieName = 'session'

export class Session extends ApplicationModel.fields({
  user: belongsTo(() => User).required(),
  token: string().required().unique().hidden(),
}) {
  static async start(user: User, cookies: Cookies): Promise<void> {
    // Signing in again replaces the session of this browser.
    await (await Session.current(cookies))?.destroy()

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

  /** Signs the user out in every browser. */
  static async endAll(user: User): Promise<void> {
    await db()
      .delete(Session.table)
      .where(eq(Session.table.userId, user.id))
  }

  async end(cookies: Cookies): Promise<void> {
    await this.destroy()
    cookies.delete(cookieName)
  }
}
`,
}
