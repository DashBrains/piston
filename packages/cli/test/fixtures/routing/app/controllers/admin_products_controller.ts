export class AdminProductsController extends Controller {
  index() {
    return {
      store: this.params.store,
      action: 'index',
      path: pathTo(AdminProductsController, 'index', this.params.store),
    }
  }

  new() {
    return { store: this.params.store, action: 'new' }
  }

  create() {
    if (this.c.req.query('redirect') === '1') {
      return this.redirect(
        pathTo(AdminProductsController, 'show', this.params.store, 1),
      )
    }

    return { store: this.params.store, action: 'create' }
  }

  show() {
    return this.findProduct()
  }

  edit() {
    return { ...this.findProduct(), action: 'edit' }
  }

  update() {
    return { ...this.findProduct(), method: this.c.req.method }
  }

  destroy(): void {}

  archive() {
    return { ...this.findProduct(), action: 'archive' }
  }

  private findProduct() {
    return { store: this.params.store, id: this.params.id }
  }
}
