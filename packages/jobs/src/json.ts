export type Json =
  null | boolean | number | string | Json[] | { [key: string]: Json }

type NotJson =
  | undefined
  | bigint
  | symbol
  | ((...args: never[]) => unknown)
  | Date
  | ReadonlyMap<unknown, unknown>
  | ReadonlySet<unknown>

export type JsonInput<T> = unknown extends T
  ? Json
  : T extends Json
    ? T
    : T extends NotJson
      ? never
      : T extends readonly unknown[]
        ? { [K in keyof T]: JsonInput<T[K]> }
        : T extends object
          ? {
              [K in keyof T]: undefined extends T[K]
                ? JsonInput<Exclude<T[K], undefined>> | undefined
                : JsonInput<T[K]>
            }
          : never

/** JSON must carry the same input that the application supplied. */
export function jsonRoundTrip(args: unknown): string | undefined {
  try {
    const encoded = JSON.stringify(args)

    if (encoded === undefined) return undefined

    const decoded: unknown = JSON.parse(encoded)

    if (sameJsonValue(args, decoded)) return encoded
  } catch {
    // Cycles, BigInts and custom serializers can throw.
  }

  return undefined
}

function sameJsonValue(input: unknown, decoded: unknown): boolean {
  if (input === null || typeof input !== 'object') {
    return Object.is(input, decoded)
  }

  if (decoded === null || typeof decoded !== 'object') return false

  const isArray = Array.isArray(input)

  if (isArray !== Array.isArray(decoded)) return false

  const prototype: unknown = Object.getPrototypeOf(input)

  if (
    isArray
      ? prototype !== Array.prototype
      : prototype !== Object.prototype && prototype !== null
  ) {
    return false
  }

  // JSON leaves out an undefined property, which means the same as omitting it.
  const keys = Reflect.ownKeys(input).filter(
    (key) => isArray || Reflect.get(input, key) !== undefined,
  )

  if (keys.length !== Reflect.ownKeys(decoded).length) return false

  return keys.every((key) => {
    const original = Object.getOwnPropertyDescriptor(input, key)
    const copy = Object.getOwnPropertyDescriptor(decoded, key)

    return (
      original !== undefined &&
      'value' in original &&
      copy !== undefined &&
      sameJsonValue(original.value, copy.value)
    )
  })
}
