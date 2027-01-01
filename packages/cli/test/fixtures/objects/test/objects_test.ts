import { exports } from 'cloudflare:workers'
import { expect, test } from 'vitest'

test('exposes only concrete object classes and lets controllers and jobs call them', async () => {
  expect('Counter' in exports).toBe(true)
  expect('ApplicationObject' in exports).toBe(false)
  expect('BaseRoom' in exports).toBe(false)
  expect('get' in NativeObject).toBe(false)
  expect(await Counter.get().roomKind()).toBe('Counter')

  const added = await request.json.post('/counters/room-a')
  expect(added.status).toBe(200)
  expect(await added.json()).toEqual({ count: 1, memory: 1 })

  const queued = await request.json.post('/counters/room-a/queue')
  expect(queued.status).toBe(202)
  assertEnqueued(BumpCounterJob, { name: 'room-a', amount: 2 })
  await runJobs()

  const current = await request.json.get('/counters/room-a')
  expect(current.status).toBe(200)
  expect(await current.json()).toEqual({ count: 3, memory: 3 })
})

test('resets Durable Object storage and in-memory state before the next test (1)', async () => {
  expect(await Counter.get().add(4)).toEqual({ count: 4, memory: 4 })

  expect(await Counter.named('same-name').add(5)).toEqual({
    count: 5,
    memory: 5,
  })
})

test('resets Durable Object storage and in-memory state before the next test (2)', async () => {
  expect(await Counter.get().current()).toEqual({ count: 0, memory: 0 })

  expect(await Counter.named('same-name').current()).toEqual({
    count: 0,
    memory: 0,
  })
})

test('restores application and database errors across object calls', async () => {
  const quota = await request.json.get('/errors/quota')
  expect(quota.status).toBe(429)

  expect(await quota.json()).toEqual({
    error: { code: 'quota_exceeded', message: 'Too many requests.' },
  })

  const missing = await request.json.get('/errors/missing')
  expect(missing.status).toBe(404)

  expect(await missing.json()).toEqual({
    error: { code: 'record_not_found', message: 'Not found.' },
  })

  const unexpected = await request.json.get('/errors/unexpected')
  expect(unexpected.status).toBe(500)

  const body = await unexpected.text()
  expect(body).not.toContain('Internal secret failure.')

  expect(JSON.parse(body)).toEqual({
    error: { code: 'internal_error', message: 'Internal server error.' },
  })
})

test('runInObject inspects the shared and named object instances and their storage', async () => {
  await Counter.get().add(2)
  await Counter.named('eu').add(7)
  expect(await Counter.named('eu').cachedLabel('first')).toBe('first')

  const sharedCount = await runInObject(Counter, (counter) => {
    expect(counter).toBeInstanceOf(Counter)

    return counter.ctx.storage.kv.get<number>('count')
  })

  expect(sharedCount).toBe(2)

  const namedState = await runInObject(Counter, 'eu', (counter) => {
    const keys = Array.from(counter.ctx.storage.kv.list(), ([key]) => key)

    return {
      count: counter.ctx.storage.kv.get<number>('count'),
      keys,
    }
  })

  expect(namedState).toEqual({
    count: 7,
    keys: ['count', '~piston:cache:label', '~piston:object-name'],
  })
})
