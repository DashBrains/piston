import * as z from 'zod'

declare module 'hono' {
  interface ContextVariableMap {
    roomUser: string | undefined
  }
}

export class RoomChannel extends ApplicationChannel.in({ room: Room }).message({
  body: z.string().max(2000),
}) {
  override async authorize() {
    const userId = this.c.get('roomUser')

    if (userId === undefined) return false

    return { userId }
  }

  override async received(): Promise<void> {
    const { body } = this.message

    if (body === 'private failure') throw new Error('Private room error')
    if (body === 'too many') throw new QuotaExceeded('Room quota reached.')

    const message = await Room.current().post(this.member.userId, body)
    await MarkMessageJob.later({ id: message.id })
  }
}
