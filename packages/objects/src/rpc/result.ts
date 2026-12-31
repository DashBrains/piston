// Models already offer these two methods to the framework. Match that shape
// without treating native values such as Date as records because of toJSON().
interface RecordValue {
  '~input'(...args: never[]): unknown
  toJSON(): object
}

export type ObjectResult<T> = T extends RecordValue
  ? ObjectResult<ReturnType<T['toJSON']>>
  : T extends
        | Rpc.BaseType
        | Rpc.Stubable
        | ReadonlyMap<unknown, unknown>
        | ReadonlySet<unknown>
    ? T
    : T extends object
      ? { [K in keyof T]: ObjectResult<T[K]> }
      : T

export function objectResult(value: unknown): unknown {
  return convert(value, new WeakMap())
}

function convert(value: unknown, seen: WeakMap<object, unknown>): unknown {
  if (value === null || typeof value !== 'object') return value
  if (seen.has(value)) return seen.get(value)

  if (Array.isArray(value)) {
    const array = new Array<unknown>(value.length)
    seen.set(value, array)
    writeFields(array, value, seen)

    return array
  }

  if (isRecord(value)) {
    const data = {}
    seen.set(value, data)
    writeFields(data, value.toJSON(), seen)

    return data
  }

  const prototype: unknown = Object.getPrototypeOf(value)

  if (prototype !== Object.prototype && prototype !== null) return value

  const data = {}
  seen.set(value, data)
  writeFields(data, value, seen)

  return data
}

function isRecord(value: object): value is RecordValue {
  return (
    '~input' in value &&
    typeof value['~input'] === 'function' &&
    'toJSON' in value &&
    typeof value.toJSON === 'function'
  )
}

function writeFields(
  target: object,
  source: object,
  seen: WeakMap<object, unknown>,
): void {
  for (const [key, value] of Object.entries(source)) {
    Object.defineProperty(target, key, {
      value: convert(value, seen),
      enumerable: true,
      configurable: true,
      writable: true,
    })
  }
}
