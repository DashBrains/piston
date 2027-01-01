import { z } from 'zod'

export class PhotoChannel extends Channel.in({ gallery: Gallery }).message({
  id: z.number().int(),
}) {
  authorize() {
    return {}
  }

  async received(): Promise<void> {
    await this.gallery.undoRemoval(this.message.id)
    this.connection.send({ done: true })
  }
}
