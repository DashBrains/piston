import { and, eq, isNull } from 'drizzle-orm'
import { Password, matchesPassword } from '../fields/index.js'
import { Query } from '../queries/index.js'
import { type Source, columnOf } from '../records/index.js'

export function authenticator(passwordFields: readonly string[]) {
  const passwords = new Set(passwordFields)

  return async function authenticateBy(
    this: Source,
    values: Readonly<Record<string, unknown>>,
  ): Promise<object | null> {
    const supplied = Object.keys(values).filter((field) => passwords.has(field))
    const [password] = supplied

    const selectors = Object.entries(values).filter(
      ([field]) => !passwords.has(field),
    )

    const candidate = password === undefined ? undefined : values[password]

    if (
      password === undefined ||
      supplied.length !== 1 ||
      typeof candidate !== 'string' ||
      selectors.length === 0
    ) {
      throw new TypeError(
        'authenticateBy() needs one password as text and at least one other field to find the record.',
      )
    }

    const conditions = selectors.map(([field, value]) => {
      const column = columnOf(this, field)

      if (value === undefined) {
        throw new TypeError(
          `The value for ${field} is undefined. Give it a value or use null to find an empty field.`,
        )
      }

      return value === null ? isNull(column) : eq(column, value)
    })

    const record = await new Query<object>(this)
      .where(and(...conditions))
      .first()

    const saved = record === null ? undefined : Reflect.get(record, password)

    const matches = await matchesPassword(
      saved instanceof Password ? saved : undefined,
      candidate,
    )

    return matches ? record : null
  }
}
