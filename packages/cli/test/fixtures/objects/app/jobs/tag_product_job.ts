import * as z from 'zod'

export class TagProductJob extends ApplicationJob.args({
  productId: z.int(),
  tag: z.string(),
}) {
  override async perform(): Promise<void> {
    const product = await Product.find(this.args.productId)
    await product.update({ name: `${product.name} [${this.args.tag}]` })
  }
}
