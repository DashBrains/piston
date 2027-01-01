import { type Context, type Handler } from 'hono'
import { ApplicationError, mergeResponse } from '../errors/index.js'
import { type InsideObjectClass } from './inside.js'

const channelObject = Symbol.for('piston.channel.object')
const openChannel = Symbol.for('piston.channel.open')

export interface InsideChannelClass<O extends InsideObjectClass> {
  readonly name: string
  readonly prototype: {
    readonly '~channelObject': (instance: O['prototype']) => O['prototype']
  }
}

class WebSocketUpgradeRequired extends ApplicationError {
  static override readonly status = 426

  constructor() {
    super('This channel requires a WebSocket upgrade.')
  }
}

class ChannelForbidden extends ApplicationError {
  static override readonly status = 403
}

export function requireChannelRequest(c: Context): void {
  if (!isWebSocketUpgrade(c)) {
    c.header('Upgrade', 'websocket')
    throw new WebSocketUpgradeRequired()
  }

  const origin = c.req.header('origin')

  if (origin !== undefined && origin !== new URL(c.req.url).origin) {
    throw new ChannelForbidden(
      'WebSocket requests must come from the same origin.',
    )
  }
}

export function isWebSocketUpgrade(c: Context): boolean {
  return c.req.header('upgrade')?.toLowerCase() === 'websocket'
}

export function createChannelHandler(
  object: InsideObjectClass,
  channel: unknown,
): { name: string; handler: Handler } {
  if (
    typeof channel !== 'function' ||
    Reflect.get(channel, channelObject) !== object
  ) {
    const name = typeof channel === 'function' ? channel.name : String(channel)
    throw new TypeError(
      `r.channel() inside ${object.name} needs a channel bound to ${object.name} with in(). Received ${name}.`,
    )
  }

  return {
    name: channel.name,
    async handler(c) {
      const open: unknown = Reflect.get(c.executionCtx, openChannel)

      if (typeof open !== 'function') {
        throw new Error(
          'This Worker cannot open r.channel(). Load it through piston() or pistonTest().',
        )
      }

      const response = (await open(channel, c)) as Response | false

      if (response === false)
        throw new ChannelForbidden('This channel refused the connection.')

      return mergeResponse(c, response)
    },
  }
}
