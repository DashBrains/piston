/// <reference lib="esnext.disposable" preserve="true" />

type Scalar = string | number | boolean | null

/** JSON data accepted by the cache. Undefined object properties are omitted. */
export type JsonValue =
  | Scalar
  | readonly JsonValue[]
  | {
      readonly [key: string]: JsonValue | undefined
      readonly [key: symbol]: undefined
    }

type CachedStoresOnlyJsonValues = {
  readonly 'cached() stores only JSON values': never
}

// Values that already satisfy JsonValue need no traversal, including recursive
// JSON types. Check the properties of interfaces without an index signature.
export type JsonInput<T> = unknown extends T
  ? CachedStoresOnlyJsonValues
  : T extends JsonValue
    ? T
    : T extends (...args: never[]) => unknown
      ? CachedStoresOnlyJsonValues
      : T extends readonly unknown[]
        ? { [K in keyof T]: JsonInput<T[K]> }
        : T extends object
          ? {
              [K in keyof T]: K extends typeof Symbol.dispose
                ? T[K]
                : K extends symbol
                  ? CachedStoresOnlyJsonValues
                  : | JsonInput<Exclude<T[K], undefined>>
                    | Extract<T[K], undefined>
            }
          : CachedStoresOnlyJsonValues

export function encodeValue(value: unknown, key: string): string {
  const parents = new Set<object>()

  function refuse(path: string, reason: string): never {
    const location = path === '' ? 'the root' : path
    throw new TypeError(
      `cached('${key}') cannot store ${reason} at ${location}. Return a string, number, boolean, null, array or plain object.`,
    )
  }

  function copy(input: unknown, path: string): JsonValue {
    if (
      input === null ||
      typeof input === 'string' ||
      typeof input === 'boolean'
    ) {
      return input
    }

    if (typeof input === 'number') {
      if (!Number.isFinite(input)) refuse(path, String(input))

      return input
    }

    if (typeof input !== 'object') refuse(path, typeof input)
    if (parents.has(input)) refuse(path, 'a circular reference')

    const prototype: unknown = Object.getPrototypeOf(input)
    const array = Array.isArray(input)

    if (
      array
        ? prototype !== Array.prototype
        : prototype !== Object.prototype && prototype !== null
    ) {
      const name: unknown =
        prototype === null
          ? undefined
          : Object.getOwnPropertyDescriptor(prototype, 'constructor')?.value

      refuse(
        path,
        typeof name === 'function' && name.name
          ? `the ${name.name}`
          : 'a class instance',
      )
    }

    parents.add(input)

    try {
      if (array) {
        const values: JsonValue[] = []

        for (let index = 0; index < input.length; index += 1) {
          const item = Object.hasOwn(input, index) ? input[index] : undefined
          values.push(copy(item, `${path}[${index}]`))
        }

        for (const property of Reflect.ownKeys(input).slice(input.length)) {
          if (property === 'length' || isRpcDisposer(input, property)) continue

          refuse(propertyPath(path, property), 'an extra array property')
        }

        return values
      }

      const fields: Record<string, JsonValue> = Object.create(null)

      for (const property of Reflect.ownKeys(input)) {
        if (isRpcDisposer(input, property)) continue

        const value: unknown = Reflect.get(input, property)

        if (value === undefined) continue

        const location = propertyPath(path, property)

        if (typeof property === 'symbol') refuse(location, 'a symbol property')

        if (!Object.prototype.propertyIsEnumerable.call(input, property)) {
          refuse(location, 'a non-enumerable property')
        }

        fields[property] = copy(value, location)
      }

      return fields
    } finally {
      parents.delete(input)
    }
  }

  return JSON.stringify(copy(value, ''))
}

function isRpcDisposer(input: object, property: string | symbol): boolean {
  return (
    property === Symbol.dispose &&
    !Object.prototype.propertyIsEnumerable.call(input, property)
  )
}

function propertyPath(path: string, property: string | symbol): string {
  if (typeof property === 'symbol') return `${path}[${String(property)}]`

  if (/^[$\p{ID_Start}_][$\p{ID_Continue}]*$/u.test(property)) {
    return `${path}.${property}`
  }

  return `${path}[${JSON.stringify(property)}]`
}
