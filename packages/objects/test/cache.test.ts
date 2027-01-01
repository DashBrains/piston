import { evictDurableObject, runInDurableObject } from 'cloudflare:test'
import { expect, test, vi } from 'vitest'
import { Counter } from './counter.js'
import { durableObjectStub } from '@pistonjs/objects/worker'

test('stores answers including undefined, then refreshes expired answers', async () => {
  const stub = Counter.named('expiry')
  const start = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start)

  try {
    expect(await stub.cachedValue('scores', '30 seconds', 1)).toBe(1)
    expect(await stub.cachedValue('scores', '30 seconds', 2)).toBe(1)
    expect(await stub.cachedValue('empty', '1 hour', undefined)).toBeUndefined()
    expect(await stub.cachedValue('empty', '1 hour', 'unused')).toBeUndefined()
    clock.mockReturnValue(start + 30_000)
    expect(await stub.cachedValue('scores', '30 seconds', 3)).toBe(3)
    expect(await stub.loads()).toEqual({ arrivals: 0, loads: 3 })
  } finally {
    clock.mockRestore()
  }
})

test.each([false, true])(
  'shares a concurrent refresh and its result when failure is %s',
  async (fail) => {
    const stub = Counter.named(`refresh-${fail}`)

    const calls = Promise.allSettled([
      stub.waitingValue(fail),
      stub.waitingValue(fail),
    ])

    try {
      await vi.waitFor(async () => {
        expect(await stub.loads()).toEqual({ arrivals: 2, loads: 1 })
      })
    } finally {
      await stub.release()
      await calls
    }

    if (fail) {
      expect(await calls).toEqual([
        {
          status: 'rejected',
          reason: expect.objectContaining({ message: 'refresh failed' }),
        },
        {
          status: 'rejected',
          reason: expect.objectContaining({ message: 'refresh failed' }),
        },
      ])

      expect(await stub.waitingValue(false)).toBe(2)
    } else {
      expect(await calls).toEqual([
        { status: 'fulfilled', value: 1 },
        { status: 'fulfilled', value: 1 },
      ])

      expect(await stub.waitingValue(false)).toBe(1)
    }
  },
)

test('a transaction does not wait for the refresh of another request', async () => {
  const stub = Counter.named('transaction-refresh')

  const values = await Promise.all([
    stub.slowValue(),
    stub.slowValueInTransaction(),
  ])

  expect(values).toEqual(['slow', 'slow'])
}, 10_000)

test('keeps cache hits across eviction and sweeps stale keys beside application data', async () => {
  const name = 'eviction'
  const native = durableObjectStub(Counter, name)
  const stub = Counter.named(name)

  expect(await stub.cachedValue('kept', '2 days', 'saved')).toBe('saved')
  expect(await stub.cachedValue('stale', '0 seconds', 'old')).toBe('old')
  expect(await stub.add(7)).toBe(7)
  await evictDurableObject(native)

  expect(await stub.cachedValue('kept', '2 days', 'unused')).toBe('saved')
  expect(await stub.loads()).toEqual({ arrivals: 0, loads: 0 })

  const keys = await runInDurableObject(native, (_instance, state) =>
    Array.from(state.storage.kv.list(), ([key]) => key),
  )

  expect(keys).toEqual(['count', '~piston:cache:kept'])
  expect(await stub.add(0)).toBe(7)
})

test('sweeps changing keys in an object that stays in memory', async () => {
  const name = 'keep-running'
  const stub = Counter.named(name)
  const start = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start)

  try {
    await stub.cachedValue('old', '1 second', 'old value')
    clock.mockReturnValue(start + 60_000)
    await stub.cachedValue('new', '1 hour', 'new value')

    const keys = await runInDurableObject(
      durableObjectStub(Counter, name),
      (_instance, state) => Array.from(state.storage.kv.list(), ([key]) => key),
    )

    expect(keys).toEqual(['~piston:cache:new'])
    expect(await stub.loads()).toEqual({ arrivals: 0, loads: 2 })
  } finally {
    clock.mockRestore()
  }
})
