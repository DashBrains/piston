import { DurableObject as CloudflareObject } from 'cloudflare:workers'
import { type CacheDuration, ObjectCache } from './cache.js'
import { type ObjectStub, objectClient } from './rpc/client.js'

export interface ObjectClass<
  T extends DurableObject<unknown> = DurableObject<unknown>,
> {
  readonly name: string
  readonly prototype: T
  readonly location?: DurableObjectLocationHint | undefined
}

/** Runs application methods next to their own Durable Object storage. */
export class DurableObject<Env = Cloudflare.Env> extends CloudflareObject<Env> {
  static readonly location?: DurableObjectLocationHint | undefined

  readonly #cache = new ObjectCache(this.ctx.storage)

  static get<T extends DurableObject<unknown>>(
    this: ObjectClass<T>,
  ): ObjectStub<T> {
    return objectClient(this, DurableObject.prototype)
  }

  static named<T extends DurableObject<unknown>>(
    this: ObjectClass<T>,
    name: string,
  ): ObjectStub<T> {
    return objectClient(this, DurableObject.prototype, name)
  }

  /** Stores a storage-serializable result, including undefined, until it expires. */
  protected cached<T>(
    key: string,
    duration: CacheDuration,
    load: () => T | PromiseLike<T>,
  ): Promise<T> {
    return this.#cache.read(key, duration, load)
  }
}
