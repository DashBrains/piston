import { literal } from './field-values.js'
import { type ParsedField, type ScalarField } from './fields.js'
import { type GeneratorName } from './names.js'
import { sample } from './templates.js'
import { type GeneratedFile } from './writer.js'

interface FactoryEntry {
  readonly field: ParsedField
  readonly expression: string
  readonly usesIndex: boolean
}

/** Builds a model's test factory with valid defaults and parent factories. */
export function modelFactory(
  { className, stem }: GeneratorName,
  fields: readonly ParsedField[],
): GeneratedFile {
  const entries = fields.flatMap((field) => {
    const entry = factoryEntry(className, field)

    return entry === undefined ? [] : [entry]
  })

  const takesValues = entries.some(({ field }) => field.type === 'references')
  const takesIndex = entries.some(({ usesIndex }) => usesIndex)

  const args = [takesIndex ? 'index' : '', takesValues ? 'values' : ''].filter(
    Boolean,
  )

  const parameters = args.length === 0 ? '()' : `({ ${args.join(', ')} })`
  const declaration = `export const ${className}Factory = factory(`
  const callback = `${takesValues ? 'async ' : ''}${parameters} => `
  const opening = entries.length === 0 ? '({})' : '({'
  const prefix = `${declaration}${className}, ${callback}${opening}`
  const long = prefix.length + (entries.length === 0 ? 1 : 0) > 80
  const outer = long ? '  ' : ''

  const lines = long
    ? [declaration, `  ${className},`, `  ${callback}${opening}`]
    : [prefix]

  if (entries.length === 0) {
    lines[lines.length - 1] += long ? ',' : ')'
  } else {
    const indent = `${outer}  `

    lines.push(
      ...entries.map((entry) => renderEntry(entry, indent)),
      `${outer}})${long ? ',' : ')'}`,
    )
  }

  if (long) lines.push(')')

  lines.push('')

  return {
    path: `test/factories/${stem}_factory.ts`,
    content: lines.join('\n'),
  }
}

function factoryEntry(
  className: string,
  field: ParsedField,
): FactoryEntry | undefined {
  if (field.type === 'references') {
    if (!field.required) return undefined

    return {
      field,
      expression: `values.${field.inputName} ?? (await ${field.parent}Factory.create()).id`,
      usesIndex: false,
    }
  }

  const value = scalarEntry(className, field)

  return value === undefined ? undefined : { field, ...value }
}

function scalarEntry(
  className: string,
  field: ScalarField,
): { expression: string; usesIndex: boolean } | undefined {
  const { type, unique, required, defaultValue } = field
  const optional = !required && defaultValue === undefined

  if (!unique && defaultValue !== undefined) {
    return { expression: literal(defaultValue), usesIndex: false }
  }

  switch (type) {
    case 'string':
    case 'text':
      if (
        !unique &&
        type === 'text' &&
        field.min === undefined &&
        field.max === undefined
      ) {
        return { expression: sample(field), usesIndex: false }
      }

      return stringEntry(className, field, optional)
    case 'integer':
    case 'float':
      return unique
        ? numberEntry(field, optional)
        : { expression: sample(field), usesIndex: false }
    case 'boolean':
      if (!unique) return { expression: sample(field), usesIndex: false }
      // SQLite allows repeated nulls in a unique column, so omit optional ones.
      if (optional) return undefined

      // A required unique boolean can hold at most two records.
      return { expression: 'index % 2 === 1', usesIndex: true }
    case 'datetime':
      return unique
        ? {
            expression: 'new Date(Date.UTC(2026, 0, index))',
            usesIndex: true,
          }
        : { expression: sample(field), usesIndex: false }
  }
}

function stringEntry(
  className: string,
  { min, max, unique }: ScalarField,
  optional: boolean,
): { expression: string; usesIndex: boolean } | undefined {
  if (max === 0) {
    if (unique && optional) return undefined

    return { expression: "''", usesIndex: false }
  }

  if (max === 1)
    return { expression: 'String((index - 1) % 10)', usesIndex: true }

  const prefixLength = className.length + 1

  if (max !== undefined && prefixLength + 4 > max) {
    return {
      expression:
        min !== undefined && min > 1
          ? `String(index).padStart(${min}, '0')`
          : 'String(index)',
      usesIndex: true,
    }
  }

  const label = `\`${className} \${index}\``

  return {
    expression:
      min !== undefined && min > prefixLength + 1
        ? `${label}.padEnd(${min}, 'x')`
        : label,
    usesIndex: true,
  }
}

/** Gives each record its own number, within limits that hold three of them. */
function numberEntry(
  { type, min, max }: ScalarField,
  optional: boolean,
): { expression: string; usesIndex: boolean } | undefined {
  const usesIndex = true

  if (min !== undefined && max !== undefined && max - min < 1000) {
    const start = min === 0 ? '' : `${min} + `

    if (type === 'float') {
      return { expression: `${start}${max - min} / (index + 1)`, usesIndex }
    }

    if (optional && max - min < 2) return undefined

    const step = `(index - 1) % ${max - min + 1}`

    return { expression: start ? `${start}(${step})` : step, usesIndex }
  }

  if (min !== undefined && min > 1) {
    return { expression: `${min} + index`, usesIndex }
  }

  if (max !== undefined && max < 1000) {
    return { expression: `${max} - index`, usesIndex }
  }

  return { expression: 'index', usesIndex }
}

function renderEntry(
  { field, expression }: FactoryEntry,
  indent: string,
): string {
  const key = `${indent}${field.inputName}:`
  const inline = `${key} ${expression},`

  if (
    inline.length <= 80 ||
    (expression.startsWith('`') && expression.endsWith('`'))
  ) {
    return inline
  }

  const nextLine = `${indent}  ${expression},`

  if (field.type === 'references' && nextLine.length > 80) {
    return `${key}\n${indent}  values.${field.inputName} ??\n${indent}  (await ${field.parent}Factory.create()).id,`
  }

  return `${key}\n${nextLine}`
}
