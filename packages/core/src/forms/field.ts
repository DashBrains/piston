import { type core } from 'zod'
import {
  defOf,
  innerType,
  isPasswordType,
  toBoolean,
  unwrap,
} from '../params/index.js'

export function inputType(name: string, schema: core.$ZodType): string {
  const def = defOf(unwrap(schema))

  if (def.type === 'file') return 'file'
  // A model's password() field can have any name.
  if (isPassword(name) || isPasswordType(schema)) return 'password'

  switch (def.type) {
    case 'number':
      return 'number'
    case 'boolean':
      return 'checkbox'
    case 'date':
      return 'datetime-local'
    case 'string':
      return (
        formatsOf(schema).find(
          (format) => format === 'email' || format === 'url',
        ) ?? 'text'
      )
  }

  return 'text'
}

export function inputStep(schema: core.$ZodType): 'any' | undefined {
  const def = defOf(unwrap(schema))

  if (def.type === 'date') return 'any'
  if (def.type !== 'number') return undefined

  return formatsOf(schema).some(isInteger) ? undefined : 'any'
}

/** The types that `mime()` allows, as the `accept` of a file input. */
export function fileAccept(schema: core.$ZodType): string | undefined {
  const def = defOf(schema)

  if (def.type === 'pipe') return fileAccept(def.in) ?? fileAccept(def.out)
  if (def.type === 'array') return fileAccept(def.element)

  const inner = innerType(schema)

  if (inner !== undefined) return fileAccept(inner)

  // A model's file field checks the types itself and lists them in the bag.
  const { mime } = schema._zod.bag as { mime?: readonly string[] }

  const check = (def.checks ?? []).find(
    ({ _zod }) => _zod.def.check === 'mime_type',
  )

  return (
    mime ?? (check?._zod.def as core.$ZodCheckMimeTypeDef | undefined)?.mime
  )?.join(',')
}

/** Formats such as `email`, which `string().check(z.email())` puts in a pipe. */
function formatsOf(schema: core.$ZodType): readonly unknown[] {
  const def = defOf(schema)

  if (def.type === 'pipe') return [def.in, def.out].flatMap(formatsOf)

  const inner = innerType(schema)

  if (inner !== undefined) return formatsOf(inner)

  return rulesOf(def).map((rule) =>
    'format' in rule ? rule.format : undefined,
  )
}

/**
 * Whether an empty text can pass the rules, as far as they show without running
 * them. A rule can be slow, and a page should not wait for it.
 */
export function acceptsEmptyText(schema: core.$ZodType): boolean {
  const def = defOf(schema)

  if (def.type === 'pipe') {
    if (!acceptsEmptyText(def.in)) return false

    // A transform can turn the empty text into another value.
    return endsInTransform(def.in) || acceptsEmptyText(def.out)
  }

  const inner = innerType(schema)

  if (inner !== undefined) return acceptsEmptyText(inner)

  switch (def.type) {
    case 'any':
    case 'transform':
    case 'unknown':
      return true
    case 'union':
      return def.options.some(acceptsEmptyText)
    case 'enum':
    case 'literal':
      return schema._zod.values?.has('') ?? false
    case 'string':
      return rulesOf(def).every(allowsEmpty)
    default:
      return false
  }
}

function endsInTransform(schema: core.$ZodType): boolean {
  const def = defOf(schema)

  if (def.type === 'pipe') return endsInTransform(def.out)

  const inner = innerType(schema)

  return inner === undefined ? def.type === 'transform' : endsInTransform(inner)
}

function allowsEmpty(rule: object): boolean {
  if ('minimum' in rule) return rule.minimum === 0
  if ('length' in rule) return rule.length === 0
  if (!('format' in rule)) return true

  return (
    'pattern' in rule &&
    rule.pattern instanceof RegExp &&
    ''.search(rule.pattern) === 0
  )
}

/** The rules of a type itself and those that a check added. */
function rulesOf(def: core.$ZodTypes['_zod']['def']): readonly object[] {
  return [def, ...(def.checks ?? []).map(({ _zod }) => _zod.def)]
}

/** Whether a browser sends nothing for it when no option is selected. */
export function isList(schema: core.$ZodType): boolean {
  return ['array', 'set', 'tuple'].includes(defOf(unwrap(schema)).type)
}

function isInteger(format: unknown): boolean {
  return format === 'safeint' || format === 'int32' || format === 'uint32'
}

export function isPassword(name: string): boolean {
  return /password/i.test(name)
}

export function initialValue(schema: core.$ZodType): unknown {
  const def = defOf(schema)

  if (def.type === 'default' || def.type === 'prefault') return def.defaultValue

  const inner = innerType(schema)

  return inner === undefined ? undefined : initialValue(inner)
}

export function fieldText(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean')
    return String(value)

  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.toISOString().slice(0, -1)
  }

  return ''
}

export function isChecked(value: unknown): boolean {
  return toBoolean(value) === true
}

export function readableName(name: string): string {
  const words = name
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_.-]+/g, ' ')
    .toLowerCase()

  return words.charAt(0).toUpperCase() + words.slice(1)
}
