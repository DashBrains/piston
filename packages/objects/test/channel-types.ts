import { routes } from '@pistonjs/core'
import * as z from 'zod'
import {
  type CatalogChannel,
  ChannelRoom,
  EchoChannel,
  StatusChannel,
  TenantChannel,
} from './channel-fixture.js'
import { Channel } from '@pistonjs/objects'

abstract class ApplicationChannel extends Channel {}

class ChatChannel extends ApplicationChannel.in({ room: ChannelRoom }).message({
  body: z.string(),
}) {
  override async authorize() {
    return this.c.req.header('x-user') ? { userId: 1 } : (false as const)
  }

  override received(): void {
    const body: string = this.message.body
    const user: number = this.member.userId
    const member: { userId: number } = this.connection.member
    const room: ChannelRoom = this.room
    room.speak(body)
    void [user, member]
    // @ts-expect-error Authorize does not return a name.
    void this.member.name
  }
}

class NoMessage extends Channel.in({ room: ChannelRoom }) {
  override authorize(): null {
    return null
  }

  override received(): void {
    // @ts-expect-error No message schema was declared.
    void this.message
  }
}

// @ts-expect-error A concrete channel must implement authorize().
class MissingAuthorization extends Channel.in({ room: ChannelRoom }) {}

function storedMember(channel: CatalogChannel): string {
  // @ts-expect-error Cloudflare stores the record as plain data.
  void channel.member.item.update

  return channel.member.item.title
}

function invalidBindings(): void {
  // @ts-expect-error A channel binds exactly one object.
  Channel.in({})
  // @ts-expect-error A channel binds exactly one object.
  Channel.in({ room: ChannelRoom, also: ChannelRoom })
  // @ts-expect-error A channel cannot shadow a channel property.
  Channel.in({ member: ChannelRoom })
  // @ts-expect-error A channel cannot shadow cookies.
  Channel.in({ cookies: ChannelRoom })
}

routes((r) => {
  // @ts-expect-error Channels only exist inside r.inside().
  r.channel('/outside', ChatChannel)

  r.inside(
    ChannelRoom,
    () => ChannelRoom.get(),
    (r) => {
      r.scope('/room', (r) => {
        r.channel('/chat', ChatChannel)
        r.channel('/echo', EchoChannel)
        r.channel('/status', StatusChannel)
        // @ts-expect-error The channel belongs to a different object.
        r.channel('/tenant', TenantChannel)
        // @ts-expect-error A channel needs an object binding.
        r.channel('/unbound', Channel)
      })
    },
  )
})

const room = ChannelRoom.get()
// @ts-expect-error This protected name is reserved from RPC.
void room.broadcast
// @ts-expect-error This protected name is reserved from RPC.
void room.connections
void [storedMember, invalidBindings, NoMessage, MissingAuthorization]
