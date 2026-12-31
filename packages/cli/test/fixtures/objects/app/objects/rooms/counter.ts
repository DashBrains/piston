export class Counter extends BaseRoom {
  #memory = 0

  add(amount: number): { count: number; memory: number } {
    const next = (this.ctx.storage.kv.get<number>('count') ?? 0) + amount
    this.ctx.storage.kv.put('count', next)
    this.#memory += amount

    return { count: next, memory: this.#memory }
  }

  current(): { count: number; memory: number } {
    return {
      count: this.ctx.storage.kv.get<number>('count') ?? 0,
      memory: this.#memory,
    }
  }

  cachedLabel(value: string): Promise<string> {
    return this.cached('label', '1 minute', () => value)
  }

  async fail(kind: string): Promise<never> {
    if (kind === 'quota') throw new QuotaExceeded('Too many requests.')

    if (kind === 'missing') {
      await Item.find(999)
      throw new Error('Expected Item.find(999) to throw.')
    }

    throw new Error('Internal secret failure.')
  }
}
