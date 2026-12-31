import * as z from 'zod'

export class BumpCounterJob extends ApplicationJob.args({
  name: z.string(),
  amount: z.int(),
}) {
  async perform(): Promise<void> {
    await Counter.named(this.args.name).add(this.args.amount)
  }
}
