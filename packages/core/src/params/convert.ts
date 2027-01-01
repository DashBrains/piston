import { type core } from 'zod'
import { type Source } from './read-input.js'

type Type = core.$ZodType

/**
 * Converts what a request sent to what a Zod type checks. Text becomes the
 * boolean, number, date or list that the type expects, and undefined when the
 * field is left out. In JSON only a date is text. A value that does not fit
 * stays as it is, so that Zod reports it.
 */
export function convertField(
  type: Type,
  value: unknown,
  source: Source,
): Promise<unknown> {
  const repeated = source === 'text' && Array.isArray(value)

  // A form never shows a saved password, so a blank one says nothing about it.
  if (source === 'text' && isPasswordType(type) && value === '') {
    return Promise.resolve(blankValue(type))
  }

  if (source === 'text' && holdsFile(type)) {
    const chosen = (repeated ? value : [value]).filter(
      (item) => !isBlankFile(item),
    )

    if (chosen.length === 0) return Promise.resolve(blankValue(type))

    return convert(type, acceptsList(type) ? chosen : chosen.at(-1), source)
  }

  // A checkbox can follow a hidden field with the same name, and the last wins.
  return convert(
    type,
    repeated && !acceptsList(type) ? value.at(-1) : value,
    source,
  )
}

export function holdsFile(type: Type): boolean {
  const def = defOf(unwrap(type))

  return def.type === 'file' || (def.type === 'array' && holdsFile(def.element))
}

/** The type of a model's `password()` field, which marks it. */
export function isPasswordType(type: Type): boolean {
  return 'password' in unwrap(type)._zod.bag
}

/**
 * A browser sends a nameless, empty file for an input where nobody chose one.
 * workerd reads that as an empty text.
 */
export function isBlankFile(value: unknown): boolean {
  return (
    value === '' ||
    (value instanceof File && value.name === '' && value.size === 0)
  )
}

/** Left out where the type allows it, so that an edit keeps the saved one. */
function blankValue(type: Type): null | undefined {
  const canLeaveOut = type._zod.optin === 'optional'

  return !canLeaveOut && emptyValue(type) === null ? null : undefined
}

async function convert(
  type: Type,
  value: unknown,
  source: Source,
): Promise<unknown> {
  if (source === 'text' && value === '') {
    const empty = emptyValue(type)

    if (empty !== '') return empty
  }

  const inner = unwrap(type)
  const def = defOf(inner)

  switch (def.type) {
    case 'date':
      return typeof value === 'string' ? toDate(value) : value
    case 'array': {
      const isOne = source === 'text' && !Array.isArray(value)
      const items: unknown = isOne ? [value] : value

      return Array.isArray(items)
        ? Promise.all(items.map((item) => convert(def.element, item, source)))
        : items
    }
    case 'object':
      return isObject(value) ? convertObject(def.shape, value, source) : value
    case 'union':
      return convertUnion(def, value, source)
    case 'boolean':
      return source === 'text' ? toBoolean(value) : value
    case 'number':
      return source === 'text' ? toNumber(value) : value
    case 'enum':
    case 'literal':
      return source === 'text' ? toMember(inner, value) : value
    default:
      return value
  }
}

async function convertObject(
  shape: Readonly<Record<string, Type>>,
  value: Readonly<Record<string, unknown>>,
  source: Source,
): Promise<Record<string, unknown>> {
  const converted = Object.entries(shape)
    .filter(([name]) => Object.hasOwn(value, name))
    .map(async ([name, type]) => [
      name,
      await convert(type, value[name], source),
    ])

  return { ...value, ...Object.fromEntries(await Promise.all(converted)) }
}

/** Takes the first member that accepts the value it converts, as Zod does. */
async function convertUnion(
  def: core.$ZodUnionDef | core.$ZodDiscriminatedUnionDef,
  value: unknown,
  source: Source,
): Promise<unknown> {
  const members = def.options.filter((member) => canHold(def, member, value))
  const [only, ...others] = members

  if (only !== undefined && others.length === 0) {
    return convert(only, value, source)
  }

  // Trying each member on nested JSON would check every level again and again.
  if (source === 'json' && typeof value !== 'string') return value

  for (const member of members) {
    const converted = await convert(member, value, source)

    if (await accepts(member, converted)) return converted
  }

  return value
}

/** A discriminated union chooses its member by the value of one field. */
function canHold(
  def: core.$ZodUnionDef | core.$ZodDiscriminatedUnionDef,
  member: Type,
  value: unknown,
): boolean {
  if (!('discriminator' in def) || !isObject(value)) return true

  const { discriminator } = def
  const values = member._zod.propValues?.[discriminator]

  return values?.has(value[discriminator] as core.util.Primitive) ?? false
}

async function accepts(type: Type, value: unknown): Promise<boolean> {
  const { issues } = await type['~standard'].validate(value)

  return issues === undefined
}

/** What an empty text means for a type: null, a field left out or itself. */
export function emptyValue(type: Type): '' | null | undefined {
  const def = defOf(type)
  const inner = innerType(type)
  const empty = inner === undefined ? '' : emptyValue(inner)

  switch (def.type) {
    case 'null':
    case 'nullable':
      return null
    case 'optional':
      // exactOptional() rejects undefined, so the text was sent on purpose.
      if (type._zod.traits.has('$ZodExactOptional')) return empty

      return empty === null ? null : undefined
    case 'default':
    case 'prefault':
      return empty === null ? null : undefined
    case 'nonoptional':
      return empty === undefined ? '' : empty
    case 'union': {
      const values = def.options.map(emptyValue)

      if (values.includes(null)) return null

      return values.includes(undefined) ? undefined : ''
    }
    default:
      return empty
  }
}

export function acceptsList(type: Type): boolean {
  const def = defOf(unwrap(type))

  switch (def.type) {
    case 'array':
    case 'tuple':
    // These see what the request sent.
    case 'any':
    case 'custom':
    case 'transform':
    case 'unknown':
      return true
    case 'union':
      return def.options.some(acceptsList)
    default:
      return false
  }
}

export function unwrap(type: Type): Type {
  const inner = innerType(type)

  return inner === undefined ? type : unwrap(inner)
}

/** The type inside a wrapper that sees the value first. */
export function innerType(type: Type): Type | undefined {
  const def = defOf(type)

  switch (def.type) {
    case 'catch':
    case 'default':
    case 'nonoptional':
    case 'nullable':
    case 'optional':
    case 'prefault':
    case 'readonly':
      return def.innerType
    case 'lazy':
      return def.getter()
    case 'pipe':
      return def.in
    default:
      return undefined
  }
}

export function defOf(type: Type): core.$ZodTypes['_zod']['def'] {
  return (type as core.$ZodTypes)._zod.def
}

const booleans: ReadonlyMap<unknown, boolean> = new Map([
  ['on', true],
  ['true', true],
  ['1', true],
  ['off', false],
  ['false', false],
  ['0', false],
])

export function toBoolean(value: unknown): unknown {
  return booleans.get(value) ?? value
}

// What HTML calls a valid floating-point number. Number() also reads '' and 0x1.
const numberText = /^-?(\d+(\.\d+)?|\.\d+)(e[+-]?\d+)?$/i

function toNumber(value: unknown): unknown {
  if (typeof value !== 'string' || !numberText.test(value)) return value

  const number = Number(value)

  return Number.isFinite(number) ? number : value
}

/** An enum and a literal can list texts, numbers and booleans. */
function toMember(type: Type, value: unknown): unknown {
  const candidates = [value, toNumber(value), toBoolean(value)]

  const member = candidates.find((candidate) =>
    type._zod.values?.has(candidate as core.util.Primitive),
  )

  return member ?? value
}

// What date and datetime-local fields and toISOString() write.
const dateText =
  /^(\d{4}-\d{2}-\d{2})(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/

/** Reads a text without a time zone as UTC, the time zone of every Worker. */
function toDate(text: string): Date | string {
  const [, day] = dateText.exec(text) ?? []

  if (day === undefined) return text

  const date = new Date(text)

  if (Number.isNaN(date.getTime())) return text

  // JavaScript reads 2026-02-30 as March 2.
  return new Date(day).toISOString().startsWith(day) ? date : text
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
