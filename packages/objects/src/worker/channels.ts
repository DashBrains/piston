import { type Context } from 'hono'
import { type core } from 'zod'
import {
  acceptChannel,
  authorizeMember,
  channelFor,
  connectionFor,
  isChannelSocket,
  readAttachment,
  schemaFor,
} from '../channels/index.js'
import { type DurableObject } from '../durable-object.js'
import { outgoingObjectError } from '../rpc/errors.js'
import { forwardedUpgrade } from '../rpc/inside.js'
import {
  type InsideExport,
  executionContext,
  runInNamedObject,
} from './inside.js'

const openChannel = Symbol.for('piston.channel.open')

interface FieldIssue {
  readonly path: readonly PropertyKey[]
  readonly message: string
}

export interface ChannelHandlers {
  readonly byName: (name: string) => unknown
  readonly validationMessage: (issue: core.$ZodRawIssue) => string
  readonly invalid: (issues: readonly FieldIssue[]) => unknown
  readonly failure: (error: unknown) => unknown
}

type SocketEvents = Pick<
  DurableObject<unknown>,
  'fetch' | 'webSocketMessage' | 'webSocketClose' | 'webSocketError'
>

export function addChannelMethods<Wrapper extends object>(
  prototype: Wrapper & SocketEvents,
  entry: InsideExport<Wrapper>,
  channels: ChannelHandlers,
): void {
  const { object, handlers, state, env } = entry
  const { fetch, webSocketMessage, webSocketClose, webSocketError } = prototype

  async function withChannel(
    wrapper: Wrapper,
    socket: WebSocket,
    event: 'message' | 'close',
    message?: string | ArrayBuffer,
  ): Promise<void> {
    const attachment = readAttachment(socket)

    const channel =
      attachment === null
        ? undefined
        : channelFor(object, channels.byName(attachment.channel))

    if (attachment === null || channel === undefined) {
      channels.failure(
        new Error(
          `WebSocket channel ${attachment?.channel ?? '(missing attachment)'} is no longer available on ${object.name}.`,
        ),
      )

      if (event === 'message') socket.close(1012, 'Channel unavailable')

      return
    }

    const connection = connectionFor(socket, attachment.member)

    try {
      await runInNamedObject(
        entry,
        wrapper,
        attachment.name,
        async (instance) => {
          if (event === 'close') {
            await new channel({ object: instance, connection }).disconnected?.()

            return
          }

          const input = readMessage(message)
          const schema = schemaFor(channel)

          if (input === undefined || schema === undefined) {
            connection.send(
              channels.invalid([
                {
                  path: [],
                  message:
                    input === undefined
                      ? 'The message must be JSON text.'
                      : 'This channel does not accept messages.',
                },
              ]),
            )

            return
          }

          const parsed = await schema.safeParseAsync(input, {
            error: channels.validationMessage,
          })

          if (!parsed.success) {
            connection.send(channels.invalid(parsed.error.issues))

            return
          }

          await new channel({
            object: instance,
            connection,
            message: parsed.data,
          }).received?.()
        },
      )
    } catch (error) {
      const body = channels.failure(error)

      if (event === 'message' && socket.readyState === WebSocket.OPEN) {
        try {
          connection.send(body)
        } catch (failure) {
          channels.failure(failure)
        }
      }
    }
  }

  Object.defineProperties(prototype, {
    fetch: {
      async value(this: Wrapper, request: Request): Promise<Response> {
        const upgrade = forwardedUpgrade(request)

        if (upgrade === undefined) {
          if (fetch !== undefined) return fetch.call(this, request)

          throw new Error('Handler does not export a fetch() function.')
        }

        if (handlers.answer === undefined) {
          throw new Error(
            `This Worker cannot answer r.channel() in ${object.name}. Load it through piston() or pistonTest().`,
          )
        }

        const ctx = state(this)
        const answer = handlers.answer

        return runInNamedObject(entry, this, upgrade.name, (instance) =>
          answer(object, {
            route: upgrade.route,
            request,
            env: env(this),
            executionCtx: Object.assign(executionContext(ctx), {
              async [openChannel](
                definition: unknown,
                context: Context<{ Bindings: Cloudflare.Env }>,
              ): Promise<Response | false> {
                const channel = channelFor(object, definition)

                if (channel === undefined) {
                  throw new TypeError(
                    `Cannot open a channel for ${object.name}.`,
                  )
                }

                const member = await new channel({
                  object: instance,
                  context,
                })[authorizeMember]()

                if (member === false) return false

                const { 0: client, 1: socket } = new WebSocketPair()

                acceptChannel(ctx, socket, {
                  channel: channel.name,
                  name: upgrade.name,
                  member,
                })

                const connection = connectionFor(
                  socket,
                  readAttachment(socket)?.member,
                )

                try {
                  await new channel({
                    object: instance,
                    connection,
                  }).connected?.()
                } catch (error) {
                  channels.failure(error)
                }

                return new Response(null, { status: 101, webSocket: client })
              },
            }),
          }),
        ).catch((error: unknown) => {
          throw outgoingObjectError(error)
        })
      },
    },
    webSocketMessage: {
      async value(
        this: Wrapper,
        socket: WebSocket,
        message: string | ArrayBuffer,
      ): Promise<void> {
        if (!isChannelSocket(state(this), socket)) {
          return webSocketMessage?.call(this, socket, message)
        }

        await withChannel(this, socket, 'message', message)
      },
    },
    webSocketClose: {
      async value(
        this: Wrapper,
        socket: WebSocket,
        code: number,
        reason: string,
        clean: boolean,
      ): Promise<void> {
        if (!isChannelSocket(state(this), socket)) {
          return webSocketClose?.call(this, socket, code, reason, clean)
        }

        try {
          if (socket.readyState !== WebSocket.CLOSED && code !== 1006) {
            if (code === 1005) socket.close()
            else socket.close(code, reason)
          }
        } catch (error) {
          channels.failure(error)
        }

        await withChannel(this, socket, 'close')
      },
    },
    webSocketError: {
      async value(
        this: Wrapper,
        socket: WebSocket,
        error: unknown,
      ): Promise<void> {
        if (!isChannelSocket(state(this), socket)) {
          return webSocketError?.call(this, socket, error)
        }

        channels.failure(error)

        // Cloudflare does not call webSocketClose after an error.
        await withChannel(this, socket, 'close')
      },
    },
  })
}

function readMessage(message: string | ArrayBuffer | undefined): unknown {
  if (typeof message !== 'string') return undefined

  try {
    return JSON.parse(message)
  } catch {
    return undefined
  }
}
