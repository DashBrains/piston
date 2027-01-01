import { type Model } from '@pistonjs/database'
import { expectTypeOf } from 'vitest'
import { type JsonValue, cached } from '../src/cache/index.js'

interface Rates {
  readonly values: readonly [number, null, boolean]
  readonly labels: Record<string, string>
  readonly source?: { name: string; note?: string | undefined }
}

interface InvalidRates {
  updatedAt?: Date
}

interface RateTree {
  rates: Rates
  children: readonly RateTree[]
}

type RecursiveJson =
  | string
  | readonly RecursiveJson[]
  | {
      readonly [key: string]: RecursiveJson
    }

// The package typecheck checks these calls without executing them.
export function checkCacheTypes(
  rates: Rates,
  record: Model,
  invalid: InvalidRates,
  union: Rates | Date,
): void {
  expectTypeOf(cached('rates', '10 minutes', async () => rates)).toEqualTypeOf<
    Promise<Rates>
  >()

  expectTypeOf(
    cached<Rates>('rates', '10 minutes', async () => rates),
  ).toEqualTypeOf<Promise<Rates>>()

  expectTypeOf(cached('rates', '1 second', () => rates)).toEqualTypeOf<
    Promise<Rates>
  >()

  expectTypeOf(
    cached('maybe', '1 day', () => rates.source ?? null),
  ).toEqualTypeOf<Promise<NonNullable<Rates['source']> | null>>()

  // A literal widens, as it does for any other function.
  expectTypeOf(cached('text', '1 day', () => 'idle')).toEqualTypeOf<
    Promise<string>
  >()

  expectTypeOf(
    cached('literals', '1 day', async () => ({ ready: false, ids: [1] })),
  ).toEqualTypeOf<Promise<{ ready: boolean; ids: number[] }>>()

  void cached('optional', '1 second', () => ({ value: undefined }))
  void cached('scalars', '1 second', () => [[], 1, true, 'x', null])
  // @ts-expect-error A Date does not round trip as a Date.
  void cached('date', '1 day', () => new Date())
  // @ts-expect-error A model instance is not plain JSON.
  void cached('record', '1 day', async () => record)
  // @ts-expect-error Nested array elements must also be JSON values.
  void cached('map', '1 day', () => [new Map()])
  // @ts-expect-error Optional properties may not contain non-JSON types.
  void cached('invalid', '1 day', () => invalid)
  // @ts-expect-error Every member of a union must be JSON.
  void cached('union', '1 day', () => union)
  // @ts-expect-error A function cannot be stored.
  void cached('function', '1 day', () => ({ fn: () => true }))
  // @ts-expect-error A bigint cannot be stored.
  void cached('bigint', '1 day', () => 1n)
  // @ts-expect-error A symbol cannot be stored.
  void cached('symbol', '1 day', () => Symbol('rates'))
  // @ts-expect-error A property name cannot be a symbol.
  void cached('symbol-key', '1 day', () => ({ [Symbol.iterator]: undefined }))
  // @ts-expect-error Array entries cannot be undefined.
  void cached('empty-array-entry', '1 day', () => [undefined])
  // @ts-expect-error Undefined cannot be the whole value.
  void cached('undefined', '1 day', () => undefined)
}

export function checkRecursiveCacheTypes(
  tree: RateTree,
  json: RecursiveJson,
): void {
  expectTypeOf(cached('tree', '1 minute', () => tree)).toEqualTypeOf<
    Promise<RateTree>
  >()

  expectTypeOf(cached('json', '1 minute', () => json)).toEqualTypeOf<
    Promise<RecursiveJson>
  >()
}

export function cacheById<T extends { id: number }>(value: T): Promise<T> {
  return cached('by-id', '1 minute', () => value)
}

export function cacheJson<T extends JsonValue>(value: T): Promise<T> {
  return cached('generic', '1 minute', async () => value)
}

export function checkUnconstrainedCacheType<T>(value: T): void {
  // @ts-expect-error A generic value needs a constraint that satisfies JsonValue.
  void cached('generic', '1 minute', () => value)
}
