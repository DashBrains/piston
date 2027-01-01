import { Cookies } from '@pistonjs/core/cookies'
import { type Context } from 'hono'
import { type ZodObject, type ZodRawShape, type output, object } from 'zod'
import { type DurableObject, type ObjectClass } from '../durable-object.js'
import { type ObjectResult } from '../rpc/result.js'

const objectClass = Symbol.for('piston.object.class')
const channelObject = Symbol.for('piston.channel.object')
const binding = Symbol('channelBinding')
const messageSchema = Symbol('channelMessage')
export const authorizeMember = Symbol('authorizeMember')

export interface ChannelConnection<Member> {
  readonly member: Member
  send(data: unknown): void
  close(code?: number, reason?: string): void
}

export type ChannelMember<C extends Channel> = ObjectResult<
  Exclude<Awaited<ReturnType<C['authorize']>>, false>
>

export interface ChannelInput {
  readonly object: DurableObject<unknown>
  readonly context?: Context<{ Bindings: Cloudflare.Env }> | undefined
  readonly connection?: ChannelConnection<unknown> | undefined
  readonly message?: unknown
}

interface ChannelBase {
  readonly name: string
  readonly prototype: Channel
}

type Base = ChannelBase & (abstract new (input: ChannelInput) => Channel)

type WithFields<B extends Base, Fields> = Omit<B, 'prototype'> & {
  readonly prototype: InstanceType<B> & Fields
  new (input: ChannelInput): InstanceType<B> & Fields
}

type Reserved = keyof Channel | 'message' | '~channelObject'
type ExactlyOne<Key extends string, All = Key> = Key extends All
  ? [All] extends [Key]
    ? Key
    : never
  : never

// The abstract and optional callbacks do not exist on the prototype.
const reservedNames: ReadonlySet<string> = new Set([
  'message',
  '~channelObject',
  'authorize',
  'connected',
  'received',
  'disconnected',
] satisfies Reserved[])

type ObjectBinding = readonly [name: string, object: ObjectClass]

/** Runs a browser connection's callbacks inside one Durable Object. */
export abstract class Channel {
  static readonly [binding]?: ObjectBinding
  static readonly [messageSchema]?: ZodObject

  static get [channelObject](): ObjectClass | undefined {
    return this[binding]?.[1]
  }

  #context: ChannelInput['context']
  #cookies?: Cookies
  readonly #connection: ChannelInput['connection']

  constructor(input: ChannelInput) {
    this.#context = input.context
    this.#connection = input.connection

    const definition = this.constructor as typeof Channel
    const name = definition[binding]?.[0]

    if (name !== undefined)
      Object.defineProperty(this, name, { value: input.object })

    if (definition[messageSchema] !== undefined && 'message' in input) {
      Object.defineProperty(this, 'message', { value: input.message })
    }
  }

  static in<B extends Base, const Objects extends Record<string, ObjectClass>>(
    this: B,
    objects: Objects &
      ([keyof Objects] extends [never]
        ? never
        : keyof Objects extends ExactlyOne<keyof Objects & string>
          ? unknown
          : never) &
      Record<Extract<keyof Objects, Reserved | keyof InstanceType<B>>, never>,
  ): WithFields<
    B,
    { readonly [K in keyof Objects]: Objects[K]['prototype'] } & {
      readonly '~channelObject': (
        value: Objects[keyof Objects]['prototype'],
      ) => Objects[keyof Objects]['prototype']
    }
  >
  static in(
    this: typeof Channel,
    objects: Record<string, ObjectClass>,
  ): object {
    if (this[binding] !== undefined) {
      throw new TypeError(
        'This channel already binds an object. Call in() only once.',
      )
    }

    const keys = Reflect.ownKeys(objects)
    const name = keys[0]

    if (keys.length !== 1 || typeof name !== 'string' || name === '') {
      throw new TypeError(
        `${this.name}.in() needs exactly one named Durable Object class.`,
      )
    }

    if (reservedNames.has(name) || name in this.prototype) {
      throw new TypeError(
        `${this.name}.in() cannot use the channel property "${name}".`,
      )
    }

    const object = objects[name]

    if (
      typeof object !== 'function' ||
      !(objectClass in object) ||
      Object.hasOwn(object, objectClass)
    ) {
      throw new TypeError(
        `${this.name}.in() needs a Durable Object class for "${name}".`,
      )
    }

    const target: ObjectBinding = [name, object]

    abstract class BoundChannel extends this {
      static override readonly [binding] = target
    }

    return BoundChannel
  }

  static message<B extends Base, Schema extends ZodObject>(
    this: B,
    schema: Schema,
  ): WithFields<B, { readonly message: output<Schema> }>
  static message<B extends Base, Shape extends ZodRawShape>(
    this: B,
    shape: Shape,
  ): WithFields<B, { readonly message: output<ZodObject<Shape>> }>
  static message(
    this: typeof Channel,
    fields: ZodObject | ZodRawShape,
  ): object {
    if (this[messageSchema] !== undefined) {
      throw new TypeError(
        'This channel already defines a message. Call message() only once.',
      )
    }

    const schema = isSchema(fields) ? fields : object(fields)

    abstract class MessageChannel extends this {
      static override readonly [messageSchema] = schema
    }

    return MessageChannel
  }

  get c(): Context<{ Bindings: Cloudflare.Env }> {
    if (this.#context === undefined) {
      throw new Error(
        'The request context is available only in authorize(). Return what you need from authorize().',
      )
    }

    return this.#context
  }

  /** The cookies of the upgrade request, available only in authorize(). */
  get cookies(): Cookies {
    const { c } = this

    return (this.#cookies ??= new Cookies(c))
  }

  get connection(): ChannelConnection<ChannelMember<this>> {
    if (this.#connection === undefined) {
      throw new Error(
        'The connection is available after authorize() accepts the request.',
      )
    }

    return this.#connection as ChannelConnection<ChannelMember<this>>
  }

  get member(): ChannelMember<this> {
    return this.connection.member
  }

  async [authorizeMember](): Promise<unknown> {
    try {
      return await this.authorize()
    } finally {
      this.#context = undefined
    }
  }

  abstract authorize(): unknown
  connected?(): unknown
  received?(): unknown
  disconnected?(): unknown
}

export interface ChannelClass extends ChannelBase {
  readonly [channelObject]: ObjectClass
  readonly [messageSchema]?: ZodObject
  new (input: ChannelInput): Channel
}

export function channelFor(
  object: ObjectClass,
  value: unknown,
): ChannelClass | undefined {
  if (
    typeof value !== 'function' ||
    !(value.prototype instanceof Channel) ||
    Reflect.get(value, channelObject) !== object
  )
    return undefined

  return value as ChannelClass
}

export function schemaFor(channel: ChannelClass): ZodObject | undefined {
  return channel[messageSchema]
}

function isSchema(value: ZodObject | ZodRawShape): value is ZodObject {
  return typeof value.safeParseAsync === 'function'
}
