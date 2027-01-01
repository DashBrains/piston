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
    await enqueueJob({ job: 'AuditItemJob', args: { name } })
  }

  queueRestock(productId: number, add: number): Promise<void> {
    return RestockProductJob.laterIn('1 minute', { productId, add })
  }

  scheduleRestock(productId: number, add: number): Promise<void> {
    return this.laterIn('1 hour', 'restockLater', productId, add)
  }

  async restockLater(productId: number, add: number): Promise<void> {
    await RestockProductJob.later({ productId, add })
  }
}
