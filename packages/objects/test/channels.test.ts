import { routes } from '@pistonjs/core'
import { evictDurableObject, runInDurableObject } from 'cloudflare:test'
import { exports } from 'cloudflare:workers'
import { expect, test, vi } from 'vitest'
import {
  ChannelRoom,
  EchoChannel,
  TenantChannel,
  channelClasses,
} from './channel-fixture.js'
import { TenantStore } from './inside-fixture.js'
import { resetRegistry } from './registry-storage.js'
import { durableObjectStub } from '@pistonjs/objects/worker'
import { Channel } from '@pistonjs/objects'

function upgrade(path: string): Promise<Response> {
  return exports.default.fetch(`https://app.test${path}`, {
    headers: {
      upgrade: 'websocket',
      accept: 'application/json',
      'x-user': 'ann',
    },
  })
}

async function connect(path: string): Promise<WebSocket> {
  const response = await upgrade(path)
  const socket = response.webSocket

  expect(response.status, socket === null ? await response.text() : '').toBe(
    101,
  )

  if (socket === null) throw new Error('Expected a WebSocket.')

  socket.accept()

  return socket
}

function receive(socket: WebSocket): Promise<unknown> {
  return new Promise((resolve) => {
    socket.addEventListener(
      'message',
      (event) => resolve(JSON.parse(event.data)),
      { once: true },
    )
  })
}

function closing(socket: WebSocket): Promise<CloseEvent> {
  return new Promise((resolve) =>
    socket.addEventListener('close', resolve, { once: true }),
  )
}

test('restores the channel class, structured member and object name after eviction', async () => {
  const socket = await connect('/echo/evicted')
  const initial = (await receive(socket)) as { connected: string }
  const room = ChannelRoom.named('evicted')

  try {
    expect(await room.online()).toEqual(['ann'])
    await evictDurableObject(durableObjectStub(ChannelRoom, 'evicted'))

    const response = receive(socket)
    socket.send(JSON.stringify({ body: ' world ' }))

    expect(await response).toEqual({
      generation: expect.any(String),
      object: { class: 'ChannelRoom', name: 'evicted' },
      user: 'ann',
      body: 'world',
      year: 1970,
    })

    expect(await response).not.toHaveProperty('generation', initial.connected)
    expect(await room.online()).toEqual(['ann'])
  } finally {
    const closed = closing(socket)
    socket.close(1000)
    await closed
  }

  await vi.waitFor(async () =>
    expect(await room.lastClose()).toBe('ann:evicted'),
  )

  expect(await room.online()).toEqual([])
})

test('runs disconnected() when a socket ends with an error', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  const socket = await connect('/echo/failed')
  const room = ChannelRoom.named('failed')

  try {
    await runInDurableObject(
      durableObjectStub(ChannelRoom, 'failed'),
      async (instance, state) => {
        const [server] = state.getWebSockets()

        if (server === undefined) throw new Error('Expected a WebSocket.')

        await instance.webSocketError?.(server, new Error('Message too large'))
      },
    )

    expect(await room.lastClose()).toBe('ann:failed')
  } finally {
    socket.close(1000)
    error.mockRestore()
  }
})

test('keeps a record as plain member data', async () => {
  await resetRegistry()
  const tenant = await TenantStore.create({ domain: 'record.example' })
  const socket = await connect(`/tenant-channel/${tenant.id}/catalog`)

  expect(await receive(socket)).toMatchObject({ item: { title: 'Lamp' } })
  socket.close(1000)
})

test('answers an upgrade with the error of a failing constructor', async () => {
  await resetRegistry()
  const tenant = await TenantStore.create({ domain: 'suspended.example' })
  await evictDurableObject(durableObjectStub(TenantStore, tenant.id))
  TenantStore.suspended = true

  try {
    const response = await upgrade(`/tenant-channel/${tenant.id}`)

    expect(response.status).toBe(403)

    expect(await response.json()).toEqual({
      rescued: 'application',
      message: 'Tenant suspended.',
    })
  } finally {
    TenantStore.suspended = false
  }
})

test('rejects binary, invalid JSON and messages on a channel without a schema', async () => {
  const socket = await connect('/echo/invalid/status')

  try {
    expect(await ChannelRoom.named('invalid').online()).toEqual([0])

    for (const data of [new ArrayBuffer(1), 'abc', 'null']) {
      const response = receive(socket)
      socket.send(data)

      expect(await response).toMatchObject({
        error: {
          code: 'invalid_input',
          fields: { base: [expect.any(String)] },
        },
      })
    }
  } finally {
    socket.close()
  }
})

test('keeps the native fetch and native WebSocket handlers separate', async () => {
  const room = durableObjectStub(ChannelRoom, 'native')

  const ordinary = await room.fetch('https://app.test/echo/native', {
    headers: {
      'x-piston-channel': JSON.stringify({
        route: 'GET /echo/:name',
        name: 'native',
      }),
    },
  })

  expect(await ordinary.text()).toBe('native fetch')

  const { webSocket: socket } = await room.fetch('https://app.test/native', {
    headers: { upgrade: 'websocket' },
  })

  if (socket === null) throw new Error('Expected a native WebSocket.')

  socket.accept()

  try {
    const reply = new Promise((resolve) =>
      socket.addEventListener('message', (event) => resolve(event.data), {
        once: true,
      }),
    )

    socket.send('hello')
    expect(await reply).toBe('native: hello')
    expect(await ChannelRoom.named('native').online()).toEqual([])
  } finally {
    socket.close(1000)
  }

  await vi.waitFor(async () => {
    expect(await ChannelRoom.named('native').lastClose()).toBe('native closed')
  })
})

test('closes a connection with 1012 when its channel class is removed', async () => {
  const socket = await connect('/echo/removed')
  await receive(socket)
  const closed = closing(socket)

  delete channelClasses.EchoChannel

  try {
    socket.send(JSON.stringify({ body: 'hello' }))
    expect((await closed).code).toBe(1012)
  } finally {
    channelClasses.EchoChannel = EchoChannel
  }
})

test('rejects a large attachment before accepting the connection', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})

  try {
    const response = await upgrade('/echo/limit/oversized')
    expect(response.status).toBe(500)
    expect(await ChannelRoom.named('limit').online()).toEqual([])

    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringMatching(
          /OversizedChannel\.authorize\(\).*16,384-byte/,
        ),
      }),
    )
  } finally {
    error.mockRestore()
  }
})

test('answers unknown registered IDs with 404 and closes sockets on destroy', async () => {
  await resetRegistry()
  const unknown = 'missing-registered'
  const response = await upgrade(`/tenant-channel/${unknown}`)
  expect(response.status).toBe(404)

  await runInDurableObject(
    durableObjectStub(TenantStore, unknown),
    (_instance, state) => {
      expect([...state.storage.kv.list()].length).toBe(0)
    },
  )

  const tenant = await TenantStore.create({ domain: 'socket.example' })
  const socket = await connect(`/tenant-channel/${tenant.id}`)
  const closed = closing(socket)

  await tenant.destroy()
  expect((await closed).type).toBe('close')
})

test('reads cookies in authorize() and refuses them afterwards', async () => {
  const response = await exports.default.fetch('https://app.test/echo/cookie', {
    headers: {
      upgrade: 'websocket',
      accept: 'application/json',
      cookie: 'user=ada',
    },
  })

  expect(response.status).toBe(101)
  const socket = response.webSocket

  if (socket === null) throw new Error('Expected a WebSocket.')

  socket.accept()
  await receive(socket)

  try {
    expect(await ChannelRoom.named('cookie').online()).toEqual(['ada'])

    const reply = receive(socket)
    socket.send(JSON.stringify({ body: 'cookies' }))

    expect(await reply).toEqual({
      cookiesError:
        'The request context is available only in authorize(). Return what you need from authorize().',
    })
  } finally {
    const closed = closing(socket)
    socket.close(1000)
    await closed
  }
})

test('rejects unsafe channel declarations during route drawing', () => {
  for (const name of ['c', 'cookies', 'message', 'authorize', 'received']) {
    expect(() => Channel.in({ [name]: ChannelRoom } as never)).toThrow(
      /channel property/,
    )
  }

  expect(() => Channel.in({} as never)).toThrow(/exactly one/)
  expect(() => EchoChannel.in({ other: ChannelRoom })).toThrow(/only once/)
  expect(() => EchoChannel.message({})).toThrow(/only once/)

  expect(() =>
    routes((r) => {
      // @ts-expect-error Exercise the runtime check.
      r.channel('/bad', EchoChannel)
    }),
  ).toThrow(/must be drawn inside/)

  expect(() =>
    routes((r) => {
      r.inside(
        ChannelRoom,
        () => ChannelRoom.get(),
        (r) => {
          // @ts-expect-error Exercise the runtime check.
          r.channel('/bad', TenantChannel)
        },
      )
    }),
  ).toThrow(/bound to ChannelRoom/)
})
