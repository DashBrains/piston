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

function fieldDefinition(
  field: ParsedField,
  kind: 'model' | 'form',
  indent: string,
): string {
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

  const prefix = `${indent}${field.name}: `
  const continuation = `${indent}  `

  const base: Method =
    field.type === 'references'
      ? ['belongsTo', `() => ${field.parent}`]
      : [kind === 'form' ? zod[field.type] : field.type]

  const chain = [base, ...methods]
    .map(([name, argument = '']) => `${name}(${argument})`)
    .join('.')

  const line = `${prefix}${kind === 'form' ? 'z.' : ''}${chain},`

  if (line.length <= 80 && !(field.type === 'references' && methods.length > 1))
    return line

  if (kind === 'form') {
    const [method, ...rest] = [base, ...methods]

    return renderChain(`${prefix}z`, [method, ...rest], continuation)
  }

  if (
    methods.length === 1 &&
    base[1] === undefined &&
    methods[0]?.[1] !== undefined
  ) {
    const [method, argument] = methods[0]

    return `${prefix}${base[0]}().${method}(\n${continuation}${argument},\n${indent}),`
  }

  const [only] = methods

  if (methods.length === 1 && only !== undefined && only[1] === undefined) {
    return renderCall(prefix + base[0], base[1], indent, `.${only[0]}(),`)
  }

  const first = renderCall(prefix + base[0], base[1], indent)

  return renderChain(first, methods, continuation)
}

function renderChain(
  base: string,
  methods: readonly Method[],
  indent: string,
): string {
  const lines = methods.map(([method, argument]) =>
    renderCall(`${indent}.${method}`, argument, indent),
  )

  return [base, ...lines].join('\n') + ','
}

function renderCall(
  prefix: string,
  argument: string | undefined,
  indent: string,
  suffix = '',
): string {
  const inline = `${prefix}(${argument ?? ''})${suffix}`

  if (argument === undefined || inline.length < 80) return inline

  return `${prefix}(\n${indent}  ${argument},\n${indent})${suffix}`
}

export function fieldClass(
  name: string,
  kind: 'model' | 'form',
  fields: readonly ParsedField[],
): string {
  const base = kind === 'model' ? 'ApplicationModel' : 'ApplicationForm'
  const start = `export class ${name} extends ${base}.fields(`
  const multiline = `${start}{`.length > 80

  const properties = fields.map((field) =>
    fieldDefinition(field, kind, multiline ? '    ' : '  '),
  )

  if (properties.length > 0) {
    if (multiline)
      return `${start}\n  {\n${properties.join('\n')}\n  },\n) {}\n`

    return `${start}{\n${properties.join('\n')}\n}) {}\n`
  }

  if (`${start}{}) {}`.length > 80) return `${start}\n  {},\n) {}\n`

  return `${start}{}) {}\n`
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
  indent = '    ',
): string[] {
  return fields.map((field) => {
    const expression = value(field)
    const key = `${indent}${field.inputName}:`
    const line = `${key} ${expression},`

    if (line.length <= 80) return line

    return `${key}\n${indent}  ${expression},`
  })
}
