import { objectResult } from '../rpc/result.js'
import { type ChannelConnection } from './channel.js'

const channelTag = '~piston:channel'

export interface ChannelAttachment {
  readonly channel: string
  readonly name: string
  readonly member: unknown
}

export function isChannelSocket(
  ctx: DurableObjectState,
  socket: WebSocket,
): boolean {
  return ctx.getTags(socket).includes(channelTag)
}

export function readAttachment(socket: WebSocket): ChannelAttachment | null {
  // Only the channel upgrade writes attachments on sockets with the Piston tag.
  return socket.deserializeAttachment() as ChannelAttachment | null
}

export function channelSockets(ctx: DurableObjectState): WebSocket[] {
  return ctx
    .getWebSockets(channelTag)
    .filter((socket) => socket.readyState === WebSocket.OPEN)
}

export function acceptChannel(
  ctx: DurableObjectState,
  socket: WebSocket,
  attachment: ChannelAttachment,
): void {
  try {
    socket.serializeAttachment(objectResult(attachment))
  } catch (cause) {
    throw new TypeError(
      `${attachment.channel}.authorize() must return structured-cloneable member data within Cloudflare's 16,384-byte WebSocket attachment limit (including channel metadata).`,
      { cause },
    )
  }

  try {
    ctx.acceptWebSocket(socket, [channelTag])
  } catch (cause) {
    throw new Error(
      'Cloudflare could not accept the WebSocket. A Durable Object can accept at most 32,768 WebSockets.',
      { cause },
    )
  }
}

export function encodeMessage(data: unknown): string {
  const encoded = JSON.stringify(data)

  if (encoded === undefined) {
    throw new TypeError('A WebSocket message must be a JSON value.')
  }

  return encoded
}

export function connectionFor<Member>(
  socket: WebSocket,
  member: Member,
): ChannelConnection<Member> {
  return {
    member,
    send(data) {
      socket.send(encodeMessage(data))
    },
    close(code, reason) {
      socket.close(code, reason)
    },
  }
}
