// Models already offer these two methods to the framework. Match that shape
// without treating native values such as Date as records because of toJSON().
interface RecordValue {
  '~input'(...args: never[]): unknown
  toJSON(): object
}

interface ResponseValue {
  '~response'(request: Request): Promise<Response>
  toJSON(): object
}

interface StubValue {
  readonly [Rpc.__RPC_STUB_BRAND]: unknown
}

/** What the caller of an object's method receives. `any` stays `any`. */
export type ObjectResult<T> = 0 extends 1 & T
  ? T
  : T extends RecordValue | ResponseValue
    ? ObjectResult<ReturnType<T['toJSON']>>
    : T extends Rpc.DurableObjectBranded
      ? never
      : T extends Rpc.Stubable
        ? Rpc.Stub<T>
        : T extends
              | Rpc.BaseType
              | StubValue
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

  if (isRecord(value) || isResponseValue(value)) {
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

export function isRecord(value: object): value is RecordValue {
  return (
    '~input' in value &&
    typeof value['~input'] === 'function' &&
    'toJSON' in value &&
    typeof value.toJSON === 'function'
  )
}

function isResponseValue(value: object): value is ResponseValue {
  return (
    '~response' in value &&
    typeof value['~response'] === 'function' &&
    'toJSON' in value &&
    typeof value.toJSON === 'function'
  )
}

function writeFields(
  target: object,
  source: object,
  seen: WeakMap<object, unknown>,
): void {
  // Reads symbols too, because Symbol.dispose tells Cloudflare what to run when
  // the caller has finished with a result.
  for (const key of Reflect.ownKeys(source)) {
    if (!Object.prototype.propertyIsEnumerable.call(source, key)) continue

    Object.defineProperty(target, key, {
      value: convert(Reflect.get(source, key), seen),
      enumerable: true,
      configurable: true,
      writable: true,
    })
  }
}
