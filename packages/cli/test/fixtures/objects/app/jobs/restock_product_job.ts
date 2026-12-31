import * as z from 'zod'

export class RestockProductJob extends ApplicationJob.args({
  productId: z.int(),
  add: z.int(),
  tag: z.string().optional(),
  fail: z.string().optional(),
}) {
  override async perform(): Promise<void> {
    if (this.args.fail === 'quota') {
      throw new QuotaExceeded('Store restock rate limit.')
    }

    const product = await Product.find(this.args.productId)
    await product.update({ price: product.price + this.args.add })

    if (this.args.tag !== undefined) {
      await TagProductJob.later({
        productId: product.id,
        tag: this.args.tag,
      })
    }
  }
}
