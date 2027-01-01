export class ProductsController extends ApplicationController {
  async index() {
    return Product.order('id').include('category')
  }

  async show() {
    return Product.find(this.c.req.param('id') ?? '')
  }

  async create() {
    const raw = await this.params.raw()
    const name = String(raw.name ?? '')
    const price = Number(raw.price ?? 0)
    const categoryName = String(raw.category ?? 'General')

    return Store.current().transaction(async () => {
      const category =
        (await Category.where({ name: categoryName }).first()) ??
        (await Category.create({ name: categoryName }))

      return Product.create({ name, price, categoryId: category.id })
    })
  }

  async update() {
    const product = await Product.find(this.c.req.param('id') ?? '')
    const input = await this.params.permit(product, 'name', 'price')
    await product.update(input)

    return product
  }

  async destroy() {
    const product = await Product.find(this.c.req.param('id') ?? '')
    await product.destroy()

    return this.c.body(null, 204)
  }

  async restock() {
    const id = Number(this.c.req.param('id'))
    const raw = await this.params.raw()
    const add = Number(raw.add ?? 10)
    const tag = typeof raw.tag === 'string' ? raw.tag : undefined
    const fail = typeof raw.fail === 'string' ? raw.fail : undefined

    await RestockProductJob.later({
      productId: id,
      add,
      ...(tag !== undefined && { tag }),
      ...(fail !== undefined && { fail }),
    })

    return this.c.body(null, 202)
  }

  async restockNow() {
    const id = Number(this.c.req.param('id'))
    const raw = await this.params.raw()
    const add = Number(raw.add ?? 5)

    await RestockProductJob.now({ productId: id, add })

    return Product.find(id)
  }

  boom(): never {
    throw new Error('Inside store explosion')
  }
}
