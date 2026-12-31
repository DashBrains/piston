import { objectResult } from './result.js'

interface ErrorClass {
  new (...args: never[]): Error
  readonly prototype: Error
}

// Only an error that Piston sent has this property. The name of an error is not
// proof of its class, because any code can set it.
const classKey = '~class'

let classes = new Map<string, ErrorClass>()
let names = new Map<object | null, string>()

/** Takes modules and finds the error classes that they export. */
export function registerObjectErrors(...modules: readonly object[]): void {
  const found = new Map<string, ErrorClass>()

  for (const module of modules) {
    for (const [name, value] of Object.entries(module)) {
      if (!isErrorClass(value)) continue

      if (found.has(name) && found.get(name) !== value) {
        throw new Error(
          `Two error classes have the name ${name}. Rename one, because the name tells callers of a Durable Object which class to use.`,
        )
      }

      found.set(name, value)
    }
  }

  classes = found
  names = new Map([...found].map(([name, value]) => [value.prototype, name]))
}

function isErrorClass(value: unknown): value is ErrorClass {
  return typeof value === 'function' && value.prototype instanceof Error
}

/** Gives an error from an object the class that it had there. */
export function restoreObjectError(error: unknown): unknown {
  if (!(error instanceof Error) || !(classKey in error)) return error

  const { [classKey]: name } = error
  const errorClass = typeof name === 'string' ? classes.get(name) : undefined
  Reflect.deleteProperty(error, classKey)

  if (error.cause !== undefined) error.cause = restoreObjectError(error.cause)

  return errorClass === undefined
    ? error
    : Object.setPrototypeOf(error, errorClass.prototype)
}

/** Copies an error with its class name and the data that RPC can carry. */
export function outgoingObjectError(
  error: unknown,
  causedBy: readonly unknown[] = [],
): unknown {
  if (!(error instanceof Error)) return error

  const copy = new Error(error.message)
  const { cause, name, stack } = error

  for (const key of Object.keys(error)) {
    // An own property with this name would hide the class from the caller.
    if (key === 'constructor') continue

    // Cloudflare drops every detail of an error when it cannot copy one of them.
    const data = copyData(() => Reflect.get(error, key))

    if (data !== undefined) Reflect.set(copy, key, data)
  }

  hide(copy, 'name', name)
  hide(copy, 'stack', stack)
  hide(copy, classKey, names.get(Object.getPrototypeOf(error)) ?? '')

  const chain = [...causedBy, error]

  if (cause !== undefined && !chain.includes(cause)) {
    const sent =
      cause instanceof Error
        ? outgoingObjectError(cause, chain)
        : copyData(() => cause)

    hide(copy, 'cause', sent)
  }

  return copy
}

function hide(error: Error, key: string, value: unknown): void {
  Object.defineProperty(error, key, {
    value,
    enumerable: false,
    configurable: true,
    writable: true,
  })
}

function copyData(read: () => unknown): unknown {
  try {
    return structuredClone(objectResult(read()))
  } catch {
    return undefined
  }
}
