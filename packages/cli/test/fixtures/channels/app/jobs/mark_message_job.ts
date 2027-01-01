import * as z from 'zod'

export class MarkMessageJob extends ApplicationJob.args({ id: z.int() }) {
  override async perform(): Promise<void> {
    const message = await Message.find(this.args.id)
    await message.update({ marked: true })
  }
}
