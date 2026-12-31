import { DurableObject as CloudflareObject } from 'cloudflare:workers'
import { type CacheDuration, ObjectCache } from './cache.js'
import { type ObjectStub, objectClient } from './rpc/client.js'
import { type ObjectResult } from './rpc/result.js'

export interface ObjectClass<
  T extends DurableObject<unknown> = DurableObject<unknown>,
> {
  readonly name: string
  readonly prototype: T
  readonly location?: DurableObjectLocationHint | undefined
  readonly models?: readonly ModelClass[] | undefined
}

/** A database model's static shape. The objects package does not load it. */
interface ModelClass {
  readonly name: string
  readonly prototype: object
  readonly table: object
}

/** Runs application methods next to their own Durable Object storage. */
export class DurableObject<Env = Cloudflare.Env> extends CloudflareObject<Env> {
  static readonly location?: DurableObjectLocationHint | undefined
  static readonly models?: readonly ModelClass[] | undefined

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

  /**
   * Stores a result until it expires, and returns it as stored. A model record
   * becomes plain data, as it does for a caller of the object.
   */
  protected cached<T>(
    key: string,
    duration: CacheDuration,
    load: () => T | PromiseLike<T>,
  ): Promise<ObjectResult<T>> {
    return this.#cache.read(key, duration, load)
  }
}
