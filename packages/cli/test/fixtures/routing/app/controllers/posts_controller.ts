export class PostsController extends Controller {
  index() {
    return { action: 'index' }
  }

  new() {
    return { action: 'new' }
  }

  create() {
    switch (this.c.req.query('answer')) {
      case 'empty':
        return
      case 'empty-custom':
        this.c.status(202)

        return
      case 'accepted':
        this.c.status(202)
        break
      case 'response':
        return this.c.text('created')
    }

    return { action: 'create' }
  }

  show() {
    return { action: 'show', id: this.c.req.param('id') }
  }

  edit() {
    return { action: 'edit', id: this.c.req.param('id') }
  }

  async update() {
    const form = await this.c.req.formData()

    return { method: this.c.req.method, titles: form.getAll('title') }
  }

  destroy(): void {}

  extra() {
    return { action: 'extra' }
  }
}
