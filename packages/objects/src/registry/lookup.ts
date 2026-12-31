import { RecordInvalid, string } from '@pistonjs/database'

const valueSchema = string().min(1).toZod()

export function lookupKeys(name: string, keys: readonly string[]): string[] {
  if (
    !Array.isArray(keys) ||
    Array.from(keys).some(
      (key: unknown) => typeof key !== 'string' || key === '',
    ) ||
    new Set(keys).size !== keys.length
  ) {
    throw new TypeError(
      `${name}.lookup needs distinct, non-empty field names. Declare static lookup as a tuple with as const.`,
    )
  }

  return [...keys].sort()
}

export function readLookup(
  name: string,
  keys: readonly string[],
  input: unknown,
): Readonly<Record<string, string>> {
  if (keys.length === 0 && input === undefined) return {}

  const record =
    input !== null && typeof input === 'object' && !Array.isArray(input)
      ? input
      : {}

  const unexpected = Reflect.ownKeys(record).filter(
    (key) => typeof key !== 'string' || !keys.includes(key),
  )

  const errors = new Map<string, string[]>(
    unexpected.map((key) => [String(key), ['This is not a lookup field.']]),
  )

  const values: [string, string][] = []

  for (const key of keys) {
    const value: unknown = Object.hasOwn(record, key)
      ? Reflect.get(record, key)
      : undefined

    if (typeof value === 'string' && valueSchema.safeParse(value).success) {
      values.push([key, value])
    } else {
      errors.set(key, ['Enter a non-empty string.'])
    }
  }

  if (errors.size > 0 || keys.length === 0) {
    throw new RecordInvalid(
      name,
      errors.size > 0
        ? Object.fromEntries(errors)
        : { lookup: ['Call create() without lookup values for this class.'] },
    )
  }

  return Object.fromEntries(values)
}

export function lookupKey(
  name: string,
  values: Readonly<Record<string, string>>,
): string {
  return JSON.stringify([name, Object.entries(values)])
}

export function lookupTaken(
  name: string,
  keys: readonly string[],
): RecordInvalid {
  return new RecordInvalid(
    name,
    Object.fromEntries(
      keys.map((field) => [field, ['This lookup is already taken.']]),
    ),
  )
}
