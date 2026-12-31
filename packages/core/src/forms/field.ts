import { type core } from 'zod'
import { defOf, innerType, toBoolean, unwrap } from '../params/index.js'

export function inputType(name: string, schema: core.$ZodType): string {
  if (isPassword(name)) return 'password'

  const def = defOf(unwrap(schema))

  switch (def.type) {
    case 'number':
      return 'number'
    case 'boolean':
      return 'checkbox'
    case 'date':
      return 'datetime-local'
    case 'file':
      return 'file'
    case 'string':
      if ('format' in def && (def.format === 'email' || def.format === 'url')) {
        return def.format
      }

      for (const check of def.checks ?? []) {
        const rule = check._zod.def

        if (
          'format' in rule &&
          (rule.format === 'email' || rule.format === 'url')
        ) {
          return rule.format
        }
      }
  }

  return 'text'
}

export function inputStep(schema: core.$ZodType): 'any' | undefined {
  const def = defOf(unwrap(schema))

  if (def.type === 'date') return 'any'
  if (def.type !== 'number') return undefined

  if ('format' in def && isInteger(def.format)) return undefined

  const integer = def.checks?.some(
    ({ _zod: { def: check } }) => 'format' in check && isInteger(check.format),
  )

  return integer ? undefined : 'any'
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

export function snakeCase(name: string): string {
  return name
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
}
