import * as z from 'zod'

function readSession(cookies: Cookies): Promise<string | undefined> {
  return cookies.signed.get('session')
}

export class CookieChannel extends ApplicationChannel.in({
  room: Room,
}).message({
  body: z.string(),
}) {
  override async authorize() {
    const userId = await readSession(this.cookies)

    if (userId === undefined) return false

    return { userId }
  }

  override connected(): void {
    this.connection.send({ userId: this.member.userId })
  }

  override received(): void {
    if (this.message.body === 'read cookies') {
      try {
        void this.cookies
      } catch (error) {
        this.connection.send({
          cookiesError: error instanceof Error ? error.message : String(error),
        })

        return
      }
    }

    this.connection.send({
      userId: this.member.userId,
      body: this.message.body,
    })
  }
}
