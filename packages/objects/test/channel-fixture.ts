import { type RouteBuilder } from '@pistonjs/core'
import * as z from 'zod'
import { CatalogItem, TenantStore } from './inside-fixture.js'
import { Channel, DurableObject } from '@pistonjs/objects'
import { jobObjects } from '@pistonjs/objects/worker'

export class ChannelRoom extends DurableObject {
  readonly generation = crypto.randomUUID()

  lastClose(): string | undefined {
    return this.ctx.storage.kv.get('close')
  }

  recordClose(value: string): void {
    this.ctx.storage.kv.put('close', value)
  }

  online(): (string | number)[] {
    return this.connections<EchoChannel | StatusChannel>().map(({ member }) =>
      typeof member === 'number' ? member : member.user,
    )
  }

  speak(data: string): void {
    this.broadcast(data)
  }

  override fetch(request: Request): Response {
    if (request.headers.get('upgrade') !== 'websocket') {
      return new Response('native fetch')
    }

    const { 0: client, 1: server } = new WebSocketPair()
    this.ctx.acceptWebSocket(server, ['native'])

    return new Response(null, { status: 101, webSocket: client })
  }

  override webSocketMessage(
    socket: WebSocket,
    message: string | ArrayBuffer,
  ): void {
    socket.send(`native: ${message}`)
  }

  override webSocketClose(socket: WebSocket): void {
    this.recordClose('native closed')
    socket.close()
  }
}

const currentJobObject = jobObjects().current

export class EchoChannel extends Channel.message(
  z.object({
    body: z.string().transform((body) => body.trim()),
  }),
).in({ room: ChannelRoom }) {
  override authorize() {
    if (ChannelRoom.current() !== this.room)
      throw new Error('Wrong room in authorize().')

    const name = this.c.req.header('x-user')

    // What authorize() writes, it also reads back.
    if (name !== undefined) this.cookies.set('user', name)

    const user = this.cookies.get('user')

    if (user === undefined) return false as const

    return { user, joinedAt: new Date(0) }
  }

  override connected(): void {
    this.connection.send({ connected: ChannelRoom.current().generation })
  }

  override received(): void {
    if (this.message.body === 'context') {
      // A message handler must not be able to read the upgrade request.
      void this.c
    }

    if (this.message.body === 'cookies') {
      // Reading cookies after authorize() throws the same error as this.c.
      try {
        void this.cookies
      } catch (error) {
        this.connection.send({
          cookiesError: error instanceof Error ? error.message : String(error),
        })

        return
      }
    }

    this.connection.send({
      body: this.message.body,
      user: this.member.user,
      year: this.member.joinedAt.getUTCFullYear(),
      object: currentJobObject(),
      generation: ChannelRoom.current().generation,
    })
  }

  override disconnected(): void {
    ChannelRoom.current().recordClose(
      `${this.member.user}:${currentJobObject()?.name}`,
    )
  }
}

export class StatusChannel extends Channel.in({ room: ChannelRoom }) {
  override authorize(): number {
    return 0
  }
}

export class TenantChannel extends Channel.in({ tenant: TenantStore }) {
  override authorize(): string {
    return this.c.req.param('id') ?? ''
  }
}

export class CatalogChannel extends Channel.in({ tenant: TenantStore }) {
  override async authorize() {
    return { item: await CatalogItem.create({ title: 'Lamp' }) }
  }

  override connected(): void {
    this.connection.send(this.member)
  }
}

export class OversizedChannel extends Channel.in({ room: ChannelRoom }) {
  override authorize(): string {
    return 'a'.repeat(16_384)
  }
}

export const channelClasses: Record<string, unknown> = {
  EchoChannel,
  StatusChannel,
  TenantChannel,
  CatalogChannel,
  OversizedChannel,
}

export function drawChannelRoutes(r: RouteBuilder): void {
  r.scope('/echo/:name', (r) => {
    r.inside(
      ChannelRoom,
      (c) => ChannelRoom.named(c.req.param('name')),
      (r) => {
        r.channel('/', EchoChannel)
        r.channel('/status', StatusChannel)
        r.channel('/oversized', OversizedChannel)
      },
    )
  })

  r.scope('/tenant-channel/:id', (r) => {
    r.inside(
      TenantStore,
      (c) => TenantStore.get(c.req.param('id')),
      (r) => {
        r.channel('/', TenantChannel)
        r.channel('/catalog', CatalogChannel)
      },
    )
  })
}
