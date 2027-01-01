import { literal } from './field-values.js'
import { type ParsedField, type ValueField } from './fields.js'

const zod = {
  string: 'string',
  text: 'string',
  integer: 'int',
  float: 'number',
  boolean: 'boolean',
  datetime: 'date',
  file: 'file',
  password: 'string',
} as const

type Method = readonly [name: string, argument?: string]
type FieldKind = 'model' | 'form' | 'job' | 'channel'

function fieldDefinition(field: ParsedField, kind: FieldKind): string {
  const isZod = kind === 'form' || kind === 'job' || kind === 'channel'
  const isJson = kind === 'job' || kind === 'channel'
  const methods: Method[] = []

  if (kind === 'model' && field.required) methods.push(['required'])
  if (field.unique) methods.push(['unique'])

  if (field.type === 'file') {
    if (field.max !== undefined) {
      methods.push(['max', isZod ? String(field.maxBytes) : literal(field.max)])
    }

    if (field.mime !== undefined) {
      methods.push(['mime', `[${field.mime.map(literal).join(', ')}]`])
    }

    if (field.public) methods.push(['public'])
    if (field.hidden) methods.push(['hidden'])
    if (isZod && !field.required) methods.push(['optional'])
  } else if (field.type === 'password') {
    if (field.min !== undefined) methods.push(['min', String(field.min)])
    if (field.max !== undefined) methods.push(['max', String(field.max)])
  } else if (field.type !== 'references') {
    const requiredText =
      isZod &&
      field.required &&
      (field.type === 'string' || field.type === 'text')

    const min = requiredText ? Math.max(field.min ?? 1, 1) : field.min

    if (min !== undefined) methods.push(['min', String(min)])
    if (field.max !== undefined) methods.push(['max', String(field.max)])

    if (field.defaultValue !== undefined) {
      const value =
        isJson && field.defaultValue instanceof Date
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
  if ((kind === 'job' || kind === 'channel') && field.type === 'datetime')
    return ['iso.datetime']

  return [zod[field.type]]
}

export function fieldShape(
  kind: FieldKind,
  fields: readonly ParsedField[],
): string {
  const properties = fields.map((field) => fieldDefinition(field, kind))

  return properties.length === 0 ? '{}' : `{\n${properties.join('\n')}\n}`
}

export function fieldClass(
  name: string,
  kind: 'model' | 'form' | 'job',
  fields: readonly ParsedField[],
): string {
  const shape = fieldShape(kind, fields)

  if (kind === 'job') {
    const base =
      fields.length === 0 ? 'ApplicationJob' : `ApplicationJob.args(${shape})`

    return `export class ${name} extends ${base} {\n  perform() {}\n}\n`
  }

  const base = kind === 'model' ? 'ApplicationModel' : 'ApplicationForm'

  return `export class ${name} extends ${base}.fields(${shape}) {}\n`
}

export function sample(field: ValueField, kind: FieldKind = 'form'): string {
  if (field.type === 'password') {
    const value = 'sample password'.slice(0, field.max)
    const min = field.min ?? 8

    return value.length >= min ? literal(value) : `'x'.repeat(${min})`
  }

  if (field.type === 'file') {
    return field.mime === undefined
      ? 'sampleFile()'
      : `sampleFile(${literal(field.mime[0] ?? 'text/plain')})`
  }

  const { type, name, min, max, defaultValue } = field
  const isJson = kind === 'job' || kind === 'channel'

  if (defaultValue !== undefined) {
    return literal(
      isJson && defaultValue instanceof Date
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
      return isJson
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
