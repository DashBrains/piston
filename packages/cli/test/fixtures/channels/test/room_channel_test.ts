import { evictDurableObject } from 'cloudflare:test'
import { exports } from 'cloudflare:workers'
import { expect, test } from 'vitest'

const path = '/rooms/general/live'

test('upgrades through both middleware layers and keeps their cookies', async () => {
  const response = await exports.default.fetch(`https://app.test${path}`, {
    headers: { upgrade: 'websocket', 'x-user': 'cookie-user' },
  })

  expect(response.status).toBe(101)
  expect(response.headers.getSetCookie()).toEqual(['outer=1', 'inside=1'])

  const socket = response.webSocket
  expect(socket).not.toBeNull()
  socket?.accept()
  socket?.close(1000)
})

test('refuses ordinary HTTP, foreign origins and unauthorized members', async () => {
  const http = await request.get(path)
  expect(http.status).toBe(426)
  expect(http.headers.get('upgrade')).toBe('websocket')

  await expect(request.connect(path)).rejects.toThrow(
    /403.*refused the connection/,
  )

  await expect(
    request.connect(path, {
      headers: { origin: 'https://elsewhere.test', 'x-user': 'ann' },
    }),
  ).rejects.toThrow(/403.*same origin/)
})

test('validates messages, reports errors and broadcasts model JSON to both browsers', async () => {
  const room = Room.named('chat')
  const live = '/rooms/chat/live'
  const ann = await request.connect(live, { headers: { 'x-user': 'ann' } })
  const bob = await request.connect(live, { headers: { 'x-user': 'bob' } })

  try {
    expect((await room.online()).sort()).toEqual(['ann', 'bob'])

    ann.send({ body: 42 })

    expect(await ann.receive()).toMatchObject({
      error: {
        code: 'invalid_input',
        message: 'Some fields are not valid.',
        fields: { body: ['Must be text'] },
      },
    })

    ann.send({ body: '' })

    expect(await ann.receive()).toMatchObject({
      error: { code: 'record_invalid', fields: { body: [expect.any(String)] } },
    })

    ann.send({ body: 'private failure' })

    expect(await ann.receive()).toEqual({
      error: { code: 'internal_error', message: 'Internal server error.' },
    })

    bob.send({ body: 'too many' })

    expect(await bob.receive()).toEqual({
      error: { code: 'quota_exceeded', message: 'Room quota reached.' },
    })

    await evictDurableObject(exports.Room.getByName('chat'))
    ann.send({ body: 'Hello' })
    const message = await ann.receive()

    expect(message).toMatchObject({
      userId: 'ann',
      body: 'Hello',
      marked: false,
    })

    expect(message).not.toHaveProperty('secret')
    expect(await bob.receive()).toEqual(message)

    const [{ id }] = await room.history()
    assertEnqueued(MarkMessageJob, { id })
    await runJobs()
    expect(await room.history()).toMatchObject([{ id, marked: true }])
  } finally {
    await Promise.all([ann.close(), bob.close()])
  }

  expect(await room.online()).toEqual([])
})

test('receive times out with the path and can wait for a later message', async () => {
  const live = '/rooms/timeout/live'
  const browser = await request.connect(live, { headers: { 'x-user': 'ann' } })

  try {
    await expect(browser.receive()).rejects.toThrow(
      'No WebSocket message arrived for /rooms/timeout/live within 2000 ms.',
    )

    browser.send({ body: 'After the timeout' })
    expect(await browser.receive()).toMatchObject({ body: 'After the timeout' })
  } finally {
    await browser.close()
  }
})

test('a channel reads a signed cookie from withCookies, refuses without it, and blocks cookies after authorize', async () => {
  const signedPath = '/rooms/signed/cookie'

  await expect(request.connect(signedPath)).rejects.toThrow(
    /403.*refused the connection/,
  )

  const browser = await request.withCookies((cookies) =>
    cookies.signed.set('session', 'ada'),
  )

  const socket = await browser.connect(signedPath)

  try {
    expect(await socket.receive()).toEqual({ userId: 'ada' })

    socket.send({ body: 'read cookies' })

    expect(await socket.receive()).toEqual({
      cookiesError:
        'The request context is available only in authorize(). Return what you need from authorize().',
    })
  } finally {
    await socket.close()
  }
})
