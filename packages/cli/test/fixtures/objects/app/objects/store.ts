export class Store extends ApplicationObject {
  static models = [Category, Product]

  addCategory(name: string) {
    return Category.create({ name })
  }

  addProduct(input: { name: string; price?: number; categoryId: number }) {
    return Product.create(input)
  }

  products() {
    return Product.order('id').include('category')
  }

  columns(): string[] {
    return this.ctx.storage.sql
      .exec<{ name: string }>("SELECT name FROM pragma_table_info('products')")
      .toArray()
      .map(({ name }) => name)
  }

  async removeCategory(id: number) {
    const category = await Category.find(id)
    await category.destroy()
  }

  async queueOutsideAudit(name: string): Promise<void> {
    await AuditItemJob.later({ name })
  }

  scheduleRestock(productId: number, add: number): Promise<void> {
    return this.laterIn('1 hour', 'restockLater', productId, add)
  }

  async restockLater(productId: number, add: number): Promise<void> {
    const product = await Product.find(productId)
    await product.update({ price: (product.price ?? 0) + add })
  }
}
