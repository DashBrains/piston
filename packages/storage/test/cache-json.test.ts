import { env, withEnv } from 'cloudflare:workers'
import { expect, test } from 'vitest'
import { cached } from '../src/cache/index.js'

const { CACHE } = env as { CACHE: KVNamespace }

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
