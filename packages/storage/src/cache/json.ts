type Scalar = string | number | boolean | null
type Json = Scalar | Json[] | { [key: string]: Json }

// Check each property so interfaces do not need a string index signature.
export type JsonInput<T> = unknown extends T
  ? Json
  : T extends Scalar
    ? T
    : T extends (...args: never[]) => unknown
      ? never
      : T extends readonly unknown[]
        ? { [K in keyof T]: JsonInput<T[K]> }
        : T extends object
          ? {
              [K in keyof T]: K extends symbol
                ? never
                : JsonInput<T[K]> | Extract<T[K], undefined>
            }
          : never

export function encodeValue(value: unknown, key: string): string {
  const parents = new Set<object>()

  function refuse(path: string, reason: string): never {
    const location = path === '' ? 'the root' : path
    throw new TypeError(
      `cached('${key}') cannot store ${reason} at ${location}. Return a string, number, boolean, null, array or plain object.`,
    )
  }

  function copy(input: unknown, path: string): Json {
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
        const values: Json[] = []

        for (let index = 0; index < input.length; index += 1) {
          const item = Object.hasOwn(input, index) ? input[index] : undefined
          values.push(copy(item, `${path}[${index}]`))
        }

        for (const property of Reflect.ownKeys(input).slice(input.length)) {
          if (property !== 'length') {
            refuse(propertyPath(path, property), 'an extra array property')
          }
        }

        return values
      }

      const fields: Record<string, Json> = Object.create(null)

      for (const property of Reflect.ownKeys(input)) {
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

function propertyPath(path: string, property: string | symbol): string {
  if (typeof property === 'symbol') return `${path}[${String(property)}]`

  if (/^[$\p{ID_Start}_][$\p{ID_Continue}]*$/u.test(property)) {
    return `${path}.${property}`
  }

  return `${path}[${JSON.stringify(property)}]`
}
