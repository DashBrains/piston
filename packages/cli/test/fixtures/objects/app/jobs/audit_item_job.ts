import * as z from 'zod'

export class AuditItemJob extends ApplicationJob.args({
  name: z.string(),
}) {
  override async perform(): Promise<void> {
    // Runs outside the Store object: Product.count() would throw if inside.
    await Item.create({ name: this.args.name })
  }
}
