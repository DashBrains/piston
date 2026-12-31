import { literal } from './field-values.js'
import { type ParsedField, type ScalarField } from './fields.js'

const zod = {
  string: 'string',
  text: 'string',
  integer: 'int',
  float: 'number',
  boolean: 'boolean',
  datetime: 'date',
} as const

type Method = readonly [name: string, argument?: string]

function fieldDefinition(field: ParsedField, kind: 'model' | 'form'): string {
  const methods: Method[] = []

  if (kind === 'model' && field.required) methods.push(['required'])
  if (field.unique) methods.push(['unique'])

  if (field.type !== 'references') {
    const requiredText =
      kind === 'form' &&
      field.required &&
      (field.type === 'string' || field.type === 'text')

    const min = requiredText ? Math.max(field.min ?? 1, 1) : field.min

    if (min !== undefined) methods.push(['min', String(min)])
    if (field.max !== undefined) methods.push(['max', String(field.max)])

    if (field.defaultValue !== undefined) {
      methods.push(['default', literal(field.defaultValue)])
    }

    if (field.hidden) methods.push(['hidden'])

    if (
      kind === 'form' &&
      !field.required &&
      field.defaultValue === undefined
    ) {
      methods.push(['optional'])
    }
  }

  const base: Method =
    field.type === 'references'
      ? ['belongsTo', `() => ${field.parent}`]
      : [kind === 'form' ? zod[field.type] : field.type]

  const chain = [base, ...methods]
    .map(([name, argument = '']) => `${name}(${argument})`)
    .join('.')

  return `  ${field.name}: ${kind === 'form' ? 'z.' : ''}${chain},`
}

export function fieldClass(
  name: string,
  kind: 'model' | 'form',
  fields: readonly ParsedField[],
): string {
  const base = kind === 'model' ? 'ApplicationModel' : 'ApplicationForm'
  const properties = fields.map((field) => fieldDefinition(field, kind))

  const shape =
    properties.length === 0 ? '{}' : `{\n${properties.join('\n')}\n}`

  return `export class ${name} extends ${base}.fields(${shape}) {}\n`
}

export function sample(field: ScalarField): string {
  const { type, name, min, max, defaultValue } = field

  if (defaultValue !== undefined) return literal(defaultValue)

  switch (type) {
    case 'string':
    case 'text': {
      const value = `Sample ${name}`.slice(0, max)

      if (min === undefined || value.length >= min) return literal(value)

      return `'x'.repeat(${min})`
    }
    case 'integer':
    case 'float':
      return String(Math.min(Math.max(1, min ?? -Infinity), max ?? Infinity))
    case 'boolean':
      return 'true'
    case 'datetime':
      return "new Date('2026-01-01T00:00:00.000Z')"
  }
}

export function propertyLines<F extends ParsedField>(
  fields: readonly F[],
  value: (field: F) => string,
): string[] {
  return fields.map((field) => `    ${field.inputName}: ${value(field)},`)
}
