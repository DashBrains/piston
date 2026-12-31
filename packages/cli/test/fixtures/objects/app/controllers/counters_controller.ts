export class CountersController extends ApplicationController {
  show() {
    const name = this.c.req.param('name') ?? 'default'

    return Counter.named(name).current()
  }

  increment() {
    const name = this.c.req.param('name') ?? 'default'

    return Counter.named(name).add(1)
  }

  async queue() {
    const name = this.c.req.param('name') ?? 'default'
    await BumpCounterJob.later({ name, amount: 2 })

    return this.c.body(null, 202)
  }

  fail() {
    const kind = this.c.req.param('kind') ?? 'unexpected'

    return Counter.get().fail(kind)
  }
}
