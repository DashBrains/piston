export class BlobsController extends ApplicationController {
  async show() {
    const key = this.c.req.param('key') ?? ''
    const object = await bucket().get(key)

    if (object === null) return this.c.text('Not found', 404)

    return { key, body: await object.text() }
  }

  async update() {
    const key = this.c.req.param('key') ?? ''
    const { body } = await this.c.req.json<{ body: string }>()
    await bucket().put(key, body)

    return { key, size: body.length }
  }
}
