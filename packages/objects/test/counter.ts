import { type CacheDuration, DurableObject } from '@pistonjs/objects'

abstract class ApplicationObject extends DurableObject {
  inherited(label: string): string {
    return `inherited ${label}`
  }

  protected appProtected(): string {
    return 'protected at compile time'
  }

  get countLabel(): string {
    return 'count'
  }
}

export class Counter extends ApplicationObject {
  static override readonly location = 'weur'

  readonly field = 42
  #arrivals = 0
  #loads = 0
  readonly #release = Promise.withResolvers<void>()

  async add(amount: number): Promise<number> {
    const count = (this.ctx.storage.kv.get<number>('count') ?? 0) + amount
    this.ctx.storage.kv.put('count', count)

    return count
  }

  async addElsewhere(name: string, amount: number): Promise<number> {
    return Counter.named(name).add(amount)
  }

  cachedValue(
    key: string,
    duration: CacheDuration,
    value: string | number | undefined,
  ): Promise<string | number | undefined> {
    return this.cached(key, duration, () => {
      this.#loads++

      return value
    })
  }

  waitingValue(fail: boolean): Promise<number> {
    this.#arrivals++

    return this.cached('waiting', '1 hour', async () => {
      const value = ++this.#loads
      await this.#release.promise

      if (fail) throw new Error('refresh failed')

      return value
    })
  }

  slowValue(): Promise<string> {
    return this.cached('slow', '1 hour', async () => {
      await scheduler.wait(200)

      return 'slow'
    })
  }

  async slowValueInTransaction(): Promise<string> {
    await scheduler.wait(50)

    return this.transaction(() => this.slowValue())
  }

  loads(): { arrivals: number; loads: number } {
    return { arrivals: this.#arrivals, loads: this.#loads }
  }

  release(): void {
    this.#release.resolve()
  }

  override async fetch(request: Request): Promise<Response> {
    return Response.json({
      path: new URL(request.url).pathname,
      count: await this.add(0),
      name: this.ctx.id.name,
    })
  }

  override async alarm(): Promise<void> {
    await this.add(10)
  }

  tryLaterIn(): Promise<void> {
    return this.laterIn('1 minute', 'add', 1)
  }

  hiddenLocally(): string {
    return this.#hidden() + this.appPrivate()
  }

  #hidden(): string {
    return 'private '
  }

  private appPrivate(): string {
    return 'method'
  }
}
