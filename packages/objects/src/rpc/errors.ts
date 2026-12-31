interface ErrorClass {
  readonly name: string
  readonly prototype: Error
}

let errorClasses = new Map<string, ErrorClass>()

/** Supplies the local prototypes of errors that may cross object RPC. */
export function registerObjectErrors(classes: readonly ErrorClass[]): void {
  const registered = new Map<string, ErrorClass>()

  for (const error of classes) {
    const previous = registered.get(error.name)

    if (previous !== undefined && previous !== error) {
      throw new Error(
        `Two object RPC error classes are named ${error.name}. Give each error a distinct class name.`,
      )
    }

    registered.set(error.name, error)
  }

  errorClasses = registered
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
