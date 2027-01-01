import { type core } from 'zod'

const required = 'Required'
const fallback = 'Is not valid'

const emptyIsRequired: ReadonlySet<string> = new Set([
  'number',
  'int',
  'bigint',
  'date',
  'boolean',
  'file',
])

const typeMessages: ReadonlyMap<string, string> = new Map([
  ['number', 'Must be a number'],
  ['int', 'Must be a whole number'],
  ['bigint', 'Must be a whole number'],
  ['date', 'Must be a valid date'],
  ['boolean', 'Must be true or false'],
  ['string', 'Must be text'],
  ['file', 'Must be a file'],
  ['array', 'Must be a list'],
  ['tuple', 'Must be a list'],
])

const formatMessages: ReadonlyMap<string, string> = new Map([
  ['email', 'Must be an email address'],
  ['url', 'Must be a URL'],
  ['uuid', 'Must be a valid UUID'],
  ['uuidv4', 'Must be a valid UUID'],
  ['uuidv6', 'Must be a valid UUID'],
  ['guid', 'Must be a valid UUID'],
])

const countedUnits: ReadonlyMap<string, readonly [string, string]> = new Map([
  ['string', ['character', 'characters']],
  ['array', ['item', 'items']],
  ['set', ['item', 'items']],
  ['map', ['entry', 'entries']],
])

const byteUnits = ['KB', 'MB', 'GB'] as const

/**
 * Turns a Zod issue into a short message for a visitor. Kept identical to the
 * copy in `@pistonjs/database` because the two packages do not import each
 * other.
 */
export function validationMessage(issue: core.$ZodRawIssue): string {
  switch (issue.code) {
    case 'invalid_type': {
      if (issue.input === undefined || issue.input === null) return required

      if (issue.input === '' && emptyIsRequired.has(issue.expected)) {
        return required
      }

      return typeMessages.get(issue.expected) ?? fallback
    }
    case 'too_big':
      return limitMessage(
        issue,
        issue.maximum,
        issue.inclusive === false
          ? { count: 'fewer than', date: 'before', value: 'less than' }
          : { count: 'at most', date: 'on or before', value: 'at most' },
      )
    case 'too_small': {
      const isBlank = issue.origin === 'string' && issue.input === ''

      if (isBlank && issue.minimum === 1 && !issue.exact) return required

      return limitMessage(
        issue,
        issue.minimum,
        issue.inclusive === false
          ? { count: 'more than', date: 'after', value: 'more than' }
          : { count: 'at least', date: 'on or after', value: 'at least' },
      )
    }
    case 'invalid_value': {
      const { input, values } = issue

      // A select sends an empty text for a choice such as "Choose a status".
      if (input === undefined || input === null || input === '') return required
      if (values.length === 0) return fallback

      return `Must be one of: ${values.map(String).join(', ')}`
    }
    case 'invalid_format':
      return formatMessages.get(issue.format) ?? 'Has the wrong format'
    case 'not_multiple_of':
      return `Must be a multiple of ${issue.divisor}`
    case 'invalid_union': {
      if (issue.input === undefined || issue.input === null) return required

      if (Array.isArray(issue.options) && issue.options.length > 0) {
        if (
          issue.discriminator !== undefined &&
          isRecord(issue.input) &&
          (issue.input[issue.discriminator] === undefined ||
            issue.input[issue.discriminator] === null)
        ) {
          return required
        }

        return `Must be one of: ${issue.options.map(String).join(', ')}`
      }

      return fallback
    }
    case 'invalid_key':
    case 'invalid_element':
      // What is wrong with the key or the value has a message already.
      return issue.issues[0]?.message ?? fallback
    default:
      return fallback
  }
}

/** How a sentence compares a count, a date and any other value to its limit. */
interface Comparison {
  readonly count: string
  readonly date: string
  readonly value: string
}

function limitMessage(
  { origin, exact }: { readonly origin: string; readonly exact?: boolean },
  limit: number | bigint,
  comparison: Comparison,
): string {
  const units = countedUnits.get(origin)

  if (units !== undefined) {
    const unit = units[Number(limit) === 1 ? 0 : 1]

    return `Must have ${exact ? 'exactly' : comparison.count} ${limit} ${unit}`
  }

  if (origin === 'date') {
    return `Must be ${comparison.date} ${formatDate(Number(limit))}`
  }

  const value = origin === 'file' ? formatBytes(Number(limit)) : limit

  return `Must be ${exact ? 'exactly' : comparison.value} ${value}`
}

function formatDate(timestamp: number): string {
  const date = new Date(timestamp)

  if (Number.isNaN(date.getTime())) return String(date)

  const iso = date.toISOString()

  if (iso.endsWith('T00:00:00.000Z')) return iso.slice(0, 10)

  const [day, time = ''] = iso.split('T')

  const clock =
    date.getUTCSeconds() === 0 && date.getUTCMilliseconds() === 0
      ? time.slice(0, 5)
      : time.slice(0, 8)

  return `${day} ${clock} UTC`
}

/** Never rounds, because the text would then name another limit. */
function formatBytes(bytes: number): string {
  // Applications write both 5_000_000 and 5 * 1024 * 1024 for 5 MB.
  for (const base of [1000, 1024]) {
    for (const [index, unit] of [...byteUnits.entries()].reverse()) {
      const count = bytes / base ** (index + 1)

      if (count >= 1 && Number.isInteger(count * 10)) return `${count} ${unit}`
    }
  }

  return `${bytes} ${bytes === 1 ? 'byte' : 'bytes'}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export interface FieldIssue {
  readonly path: readonly PropertyKey[]
  readonly message: string
}

export function messagesByField(
  issues: readonly FieldIssue[],
): Record<string, string[]> {
  const byField = Map.groupBy(
    issues,
    ({ path }) => path.map(String).join('.') || 'base',
  )

  return Object.fromEntries(
    [...byField].map(([field, list]) => [
      field,
      list.map(({ message }) => message),
    ]),
  )
}
