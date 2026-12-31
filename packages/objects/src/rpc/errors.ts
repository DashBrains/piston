interface ErrorClass {
  readonly name: string
  readonly prototype: Error
}

let errorClasses = new Map<string, ErrorClass>()

/** Takes modules and finds the error classes that they export. */
export function registerObjectErrors(...modules: readonly object[]): void {
  const found = new Map<string, ErrorClass>()

  for (const value of modules.flatMap((module): unknown[] =>
    Object.values(module),
  )) {
    if (!isErrorClass(value)) continue

    const registered = found.get(value.name)

    // Only the name crosses RPC, so a second class could take the place of an
    // error whose message Piston hides from visitors.
    if (registered !== undefined && registered !== value) {
      throw new Error(
        `Two error classes have the name ${value.name}. Rename one, because an error from a Durable Object is matched by its name.`,
      )
    }

    found.set(value.name, value)
  }

  errorClasses = found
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
