interface ErrorClass {
  readonly name: string
  readonly prototype: Error
}

let errorClasses = new Map<string, ErrorClass>()

/** Takes modules and finds the error classes that they export. */
export function registerObjectErrors(...modules: readonly object[]): void {
  errorClasses = new Map(
    modules
      .flatMap((module): unknown[] => Object.values(module))
      .filter(isErrorClass)
      .map((error) => [error.name, error]),
  )
}

function isErrorClass(value: unknown): value is ErrorClass {
  return typeof value === 'function' && value.prototype instanceof Error
}

export function restoreObjectError(error: unknown): unknown {
  if (!(error instanceof Error)) return error

  const registered = errorClasses.get(error.name)

  if (registered === undefined) return error

  return Object.setPrototypeOf(error, registered.prototype)
}

export function outgoingObjectError(error: unknown): unknown {
  if (!(error instanceof Error) || error.name !== 'RecordInvalid') return error

  const { '~record': record, ...properties } =
    Object.getOwnPropertyDescriptors(error)

  if (record === undefined) return error

  // Core uses this reference to match a failed save to a local form object.
  // Enhanced RPC copies even non-enumerable properties, including this record.
  return Object.defineProperties(new Error(error.message), properties)
}
