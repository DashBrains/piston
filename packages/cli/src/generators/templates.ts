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
type FieldKind = 'model' | 'form' | 'job'

function fieldDefinition(field: ParsedField, kind: FieldKind): string {
  const isZod = kind === 'form' || kind === 'job'
  const methods: Method[] = []

  if (kind === 'model' && field.required) methods.push(['required'])
  if (field.unique) methods.push(['unique'])

  if (field.type !== 'references') {
    const requiredText =
      isZod &&
      field.required &&
      (field.type === 'string' || field.type === 'text')

    const min = requiredText ? Math.max(field.min ?? 1, 1) : field.min

    if (min !== undefined) methods.push(['min', String(min)])
    if (field.max !== undefined) methods.push(['max', String(field.max)])

    if (field.defaultValue !== undefined) {
      const value =
        kind === 'job' && field.defaultValue instanceof Date
          ? field.defaultValue.toISOString()
          : field.defaultValue

      methods.push(['default', literal(value)])
    }

    if (field.hidden) methods.push(['hidden'])

    if (isZod && !field.required && field.defaultValue === undefined) {
      methods.push(['optional'])
    }
  }

  const base = baseMethod(field, kind)

  const chain = [base, ...methods]
    .map(([name, argument = '']) => `${name}(${argument})`)
    .join('.')

  return `  ${field.name}: ${isZod ? 'z.' : ''}${chain},`
}

function baseMethod(field: ParsedField, kind: FieldKind): Method {
  if (field.type === 'references') return ['belongsTo', `() => ${field.parent}`]
  if (kind === 'model') return [field.type]
  if (kind === 'job' && field.type === 'datetime') return ['iso.datetime']

  return [zod[field.type]]
}

export function fieldClass(
  name: string,
  kind: FieldKind,
  fields: readonly ParsedField[],
): string {
  const properties = fields.map((field) => fieldDefinition(field, kind))

  const shape =
    properties.length === 0 ? '{}' : `{\n${properties.join('\n')}\n}`

  if (kind === 'job') {
    const base =
      fields.length === 0 ? 'ApplicationJob' : `ApplicationJob.args(${shape})`

    return `export class ${name} extends ${base} {\n  perform() {}\n}\n`
  }

  const base = kind === 'model' ? 'ApplicationModel' : 'ApplicationForm'

  return `export class ${name} extends ${base}.fields(${shape}) {}\n`
}

export function sample(field: ScalarField, kind: FieldKind = 'form'): string {
  const { type, name, min, max, defaultValue } = field

  if (defaultValue !== undefined) {
    return literal(
      kind === 'job' && defaultValue instanceof Date
        ? defaultValue.toISOString()
        : defaultValue,
    )
  }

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
      return kind === 'job'
        ? "'2026-01-01T00:00:00.000Z'"
        : "new Date('2026-01-01T00:00:00.000Z')"
  }
}

export function propertyLines<F extends ParsedField>(
  fields: readonly F[],
  value: (field: F) => string,
): string[] {
  return fields.map((field) => `    ${field.inputName}: ${value(field)},`)
}
