export class Room extends ApplicationObject {
  static override models = [Message]

  async post(userId: string, body: string): Promise<Message> {
    const message = await Message.create({ userId, body, secret: 'private' })
    this.broadcast(message)

    return message
  }

  online(): string[] {
    return this.connections<RoomChannel>().map(({ member }) => member.userId)
  }

  history() {
    return Message.order('id')
  }
}
