import { env, withEnv } from 'cloudflare:workers'
import { expect, test } from 'vitest'
import { cached } from '../src/cache/index.js'
import { type CacheSource } from './worker.js'

const { CACHE, CACHE_SOURCE } = env as {
  CACHE: KVNamespace
  CACHE_SOURCE: DurableObjectNamespace<CacheSource>
}

class Rates {
  value = 1
}

const cycle: { next?: object } = {}
cycle.next = cycle

test.each([
  { value: { updatedAt: new Date() }, reason: 'the Date at .updatedAt' },
  { value: { rates: [new Map()] }, reason: 'the Map at .rates[0]' },
  { value: { 'x.y': new Rates() }, reason: 'the Rates at ["x.y"]' },
  { value: { read: () => 1 }, reason: 'function at .read' },
  { value: [undefined], reason: 'undefined at [0]' },
  { value: undefined, reason: 'undefined at the root' },
  { value: { rate: NaN }, reason: 'NaN at .rate' },
  { value: Infinity, reason: 'Infinity at the root' },
  { value: 1n, reason: 'bigint at the root' },
  { value: { value: Symbol('x') }, reason: 'symbol at .value' },
  {
    value: { [Symbol.iterator]: undefined },
    reason: 'a symbol property at [Symbol(Symbol.iterator)]',
  },
  { value: cycle, reason: 'a circular reference at .next' },
])('refuses $reason and leaves the cache empty', async ({ value, reason }) => {
  await withEnv({ CACHE }, async () => {
    // @ts-expect-error Tests runtime validation for a JavaScript caller.
    await expect(cached('invalid', '1 minute', () => value)).rejects.toThrow(
      `cached('invalid') cannot store ${reason}.`,
    )

    expect(await CACHE.get('invalid')).toBeNull()
  })
})

test('caches objects and arrays returned by a Durable Object method', async () => {
  const source = CACHE_SOURCE.getByName('cache-source')
  using object = await source.object()
  using array = await source.array()

  for (const value of [object, array]) {
    expect(
      Object.getOwnPropertyDescriptor(value, Symbol.dispose),
    ).toMatchObject({ enumerable: false, value: expect.any(Function) })
  }

  const savedObject = await cached('rpc-object', '1 minute', () => object)
  const savedArray = await cached('rpc-array', '1 minute', () => array)

  expect(savedObject).toStrictEqual({ count: 1 })
  expect(savedArray).toStrictEqual([1, 2])
  expect(Reflect.ownKeys(savedObject)).not.toContain(Symbol.dispose)
  expect(Reflect.ownKeys(savedArray)).not.toContain(Symbol.dispose)
})

test.each([{ value: {} }, { value: [1] }])(
  'refuses an enumerable Symbol.dispose on $value',
  async ({ value }) => {
    const input = Object.assign(value, { [Symbol.dispose]: () => {} })

    await expect(
      cached('enumerable-dispose', '1 minute', () => input),
    ).rejects.toThrow('at [Symbol(Symbol.dispose)]')

    expect(await CACHE.get('enumerable-dispose')).toBeNull()
  },
)

test('caches a value that refers to the same object twice', async () => {
  const item = { count: 1 }

  const saved = await cached('shared', '1 minute', () => ({
    left: item,
    right: item,
  }))

  expect(saved).toStrictEqual({ left: { count: 1 }, right: { count: 1 } })
  expect(saved.left).not.toBe(saved.right)
})
