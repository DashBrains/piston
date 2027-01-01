import { DurableObject as CloudflareObject } from 'cloudflare:workers'
import { type CacheDuration, ObjectCache } from './cache.js'
import {
  type Channel,
  type ChannelConnection,
  type ChannelMember,
  channelSockets,
  connectionFor,
  encodeMessage,
  readAttachment,
} from './channels/index.js'
import { registryFor, requireUnregistered } from './registry/connection.js'
import {
  addressedObject,
  registeredHandle,
  registeredHandles,
} from './registry/handles.js'
import {
  type AddressedObject,
  type CreateArguments,
  type LookupInput,
  type LookupValues,
  type RegisteredClass,
  type RegisteredObjectHandle,
  type UnregisteredClass,
} from './registry/types.js'
import { type ObjectStub, objectClient } from './rpc/client.js'
import {
  currentObject,
  runningObjectName,
  runInObjectTransaction,
} from './rpc/current-object.js'
import { type ObjectResult } from './rpc/result.js'
import {
  type TimerArgs,
  type TimerDelay,
  type TimerMethod,
  scheduleTimer,
} from './timers/index.js'

const objectClassSymbol = Symbol.for('piston.object.class')

export interface ObjectClass<
  T extends DurableObject<unknown> = DurableObject<unknown>,
> {
  readonly name: string
  readonly prototype: T
  readonly location?: DurableObjectLocationHint | undefined
  readonly models?: readonly ModelClass[] | undefined
  readonly lookup?: readonly string[] | undefined
}

/** A database model's static shape. The objects package does not load it. */
interface ModelClass {
  readonly name: string
  readonly prototype: object
  readonly table: object
}

/** Runs application methods next to their own Durable Object storage. */
export class DurableObject<Env = Cloudflare.Env> extends CloudflareObject<Env> {
  static readonly [objectClassSymbol] = true
  static readonly location?: DurableObjectLocationHint | undefined
  static readonly models?: readonly ModelClass[] | undefined

  readonly #cache = new ObjectCache(this.ctx.storage)

  /** The application instance running the current event. */
  static current<T extends DurableObject<unknown>>(this: ObjectClass<T>): T {
    return currentObject(this)
  }

  /** The registry ID of this instance. */
  get id(): string {
    const object = this.constructor as ObjectClass

    if (object.lookup === undefined) {
      throw new Error(
        `${object.name}.id is only available on registered objects. Declare static lookup to register this class.`,
      )
    }

    const id = this.ctx.id.name ?? runningObjectName(this.ctx.id)

    if (id === undefined) {
      throw new Error(
        `Cloudflare did not supply the registry ID for ${object.name}. Open the object with ${object.name}.find(id) or ${object.name}.get(id).`,
      )
    }

    return id
  }

  /** Commits the callback's writes to this object's storage together. */
  transaction<T>(callback: () => T | PromiseLike<T>): Promise<T> {
    return this.ctx.storage.transaction(() => runInObjectTransaction(callback))
  }

  static get<T extends DurableObject<unknown>>(
    this: UnregisteredClass<T>,
  ): ObjectStub<T>
  static get<T extends DurableObject<unknown>>(
    this: RegisteredClass<T>,
    id: string,
  ): AddressedObject<T>
  static get<T extends DurableObject<unknown>>(
    this: ObjectClass<T>,
    id?: string,
  ): ObjectStub<T> | AddressedObject<T> {
    if (arguments.length > 0) {
      registryFor(this)

      return addressedObject(this, DurableObject.prototype, id ?? '')
    }

    requireUnregistered(this)

    return objectClient(this, DurableObject.prototype)
  }

  static named<T extends DurableObject<unknown>>(
    this: UnregisteredClass<T>,
    name: string,
  ): ObjectStub<T> {
    requireUnregistered(this)

    return objectClient(this, DurableObject.prototype, name)
  }

  static async create<
    T extends DurableObject<unknown>,
    const Keys extends readonly string[],
    const Input extends LookupValues<Keys>,
  >(
    this: ObjectClass<T> & { readonly lookup: Keys },
    ...args: CreateArguments<Keys, Input>
  ): Promise<RegisteredObjectHandle<T, Keys>> {
    const registry = registryFor(this)
    const entry = await registry.create(args[0])

    return registeredHandle<T, Keys>(
      this,
      DurableObject.prototype,
      registry,
      entry,
    )
  }

  static async find<
    T extends DurableObject<unknown>,
    const Keys extends readonly string[],
  >(
    this: ObjectClass<T> & { readonly lookup: Keys },
    id: string,
  ): Promise<RegisteredObjectHandle<T, Keys>> {
    const registry = registryFor(this)
    const entry = await registry.find(id)

    return registeredHandle<T, Keys>(
      this,
      DurableObject.prototype,
      registry,
      entry,
    )
  }

  static async findBy<
    T extends DurableObject<unknown>,
    const Keys extends readonly string[],
    const Input extends LookupValues<Keys>,
  >(
    this: ObjectClass<T> & { readonly lookup: Keys },
    lookup: number extends Keys['length']
      ? 'Declare static lookup with as const.'
      : Keys extends readonly []
        ? never
        : LookupInput<Keys, Input>,
  ): Promise<RegisteredObjectHandle<T, Keys>> {
    const registry = registryFor(this)
    const entry = await registry.findBy(lookup)

    return registeredHandle<T, Keys>(
      this,
      DurableObject.prototype,
      registry,
      entry,
    )
  }

  static all<
    T extends DurableObject<unknown>,
    const Keys extends readonly string[],
  >(
    this: ObjectClass<T> & { readonly lookup: Keys },
  ): AsyncIterable<RegisteredObjectHandle<T, Keys>> {
    const registry = registryFor(this)

    return registeredHandles<T, Keys>(this, DurableObject.prototype, registry)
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

  /** Sends JSON to the object's open Piston channel connections. */
  protected broadcast(data: unknown): void {
    const sockets = channelSockets(this.ctx)

    if (sockets.length === 0) return

    const message = encodeMessage(data)

    for (const socket of sockets) {
      try {
        socket.send(message)
      } catch {
        // One disconnected peer must not stop delivery to the others.
      }
    }
  }

  /** Lists the open Piston channel connections on this object. */
  protected connections<C extends Channel>(): ChannelConnection<
    ChannelMember<C>
  >[] {
    return channelSockets(this.ctx).flatMap((socket) => {
      const attachment = readAttachment(socket)

      return attachment === null
        ? []
        : [connectionFor(socket, attachment.member as ChannelMember<C>)]
    })
  }

  /** Schedules a public method of this object to run after `delay`. */
  protected laterIn<
    This extends DurableObject<unknown>,
    Name extends keyof This & string,
    const Args extends readonly unknown[],
  >(
    this: This &
      Record<
        Name,
        ((...args: TimerArgs<Args>) => unknown) | ((...args: Args) => unknown)
      >,
    delay: TimerDelay,
    method: TimerMethod<Name>,
    ...args: Args
  ): Promise<void> {
    return scheduleTimer(
      this,
      DurableObject.prototype,
      this.ctx.storage,
      delay,
      method,
      args,
    )
  }
}
