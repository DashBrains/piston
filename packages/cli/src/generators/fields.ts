import { snakeCase } from '@pistonjs/core/names'
import { decimal, integer, type FieldValue } from './field-values.js'
import { generatorName } from './names.js'

const referenceTypes = ['references', 'belongs_to']

const scalarTypes = [
  'string',
  'text',
  'integer',
  'float',
  'boolean',
  'datetime',
] as const

type ScalarType = (typeof scalarTypes)[number]

interface Field {
  readonly argument: string
  readonly name: string
  readonly inputName: string
  readonly required: boolean
  readonly unique: boolean
}

export interface ScalarField extends Field {
  readonly type: ScalarType
  readonly min: number | undefined
  readonly max: number | undefined
  readonly defaultValue: FieldValue | undefined
  readonly hidden: boolean
}

export interface ReferenceField extends Field {
  readonly type: 'references'
  readonly parent: string
}

export type ParsedField = ScalarField | ReferenceField

const objectProperties = new Set(
  Object.getOwnPropertyNames(Object.prototype).map(snakeCase),
)

const reserved = new Set(
  [
    'id',
    'createdAt',
    'updatedAt',
    'save',
    'update',
    'reload',
    'destroy',
    'toJSON',
    ...Object.getOwnPropertyNames(Object.prototype),
  ].map(snakeCase),
)

const modifiers = new Set([
  'required',
  'unique',
  'min',
  'max',
  'default',
  'hidden',
])

export function parseFields(
  args: readonly string[],
  kind: 'model' | 'form' | 'job' | 'channel',
): ParsedField[] {
  const names = new Set<string>()

  const reservedNames =
    kind === 'job' || kind === 'channel' ? objectProperties : reserved

  return args.map((argument) => {
    try {
      const field = parseField(argument, kind)
      const slots = new Set([field.name, field.inputName])

      for (const slot of slots) {
        const normalized = snakeCase(slot)

        if (reservedNames.has(normalized)) {
          throw new Error(`The field name ${slot} is reserved.`)
        }

        if (names.has(normalized))
          throw new Error(`The field name ${slot} is already in use.`)

        names.add(normalized)
      }

      return field
    } catch (cause) {
      if (!(cause instanceof Error)) throw cause

      throw new Error(`${JSON.stringify(argument)}: ${cause.message}`, {
        cause,
      })
    }
  })
}

function parseField(
  argument: string,
  kind: 'model' | 'form' | 'job' | 'channel',
): ParsedField {
  const [rawName = '', rawType = 'string', ...parts] = splitArgument(argument)

  if (!/^[a-z][a-zA-Z0-9]*(?:_[a-zA-Z0-9]+)*$/.test(rawName)) {
    throw new Error('Use a camelCase or snake_case field name.')
  }

  const name = rawName.includes('_')
    ? snakeCase(rawName).replace(/_([a-z0-9])/g, (_, char: string) =>
        char.toUpperCase(),
      )
    : rawName

  const [type, parentName] = assignment(rawType)
  const isReference = referenceTypes.some((name) => name === type)
  const scalar = scalarTypes.find((value) => value === type)

  if (!isReference && (scalar === undefined || parentName !== undefined)) {
    const choices =
      kind === 'model'
        ? `${scalarTypes.join(', ')}, ${referenceTypes.join(' or ')}`
        : `${scalarTypes.slice(0, -1).join(', ')} or ${scalarTypes.at(-1)}`

    throw new Error(
      `Unknown field type ${JSON.stringify(rawType)}. Use ${choices}.`,
    )
  }

  if (kind === 'form' && isReference) {
    throw new Error('Forms do not accept references.')
  }

  if (kind === 'job' && isReference) {
    throw new Error(
      `Jobs do not accept references. Pass the record's id instead, as in ${name}Id:integer.`,
    )
  }

  if (kind === 'channel' && isReference) {
    throw new Error(
      `Channels do not accept references. Pass the record's id instead, as in ${name}Id:integer.`,
    )
  }

  const options = new Map<string, string | undefined>()

  for (const part of parts) {
    const [key, value] = assignment(part)

    if (!modifiers.has(key))
      throw new Error(`Unknown modifier ${JSON.stringify(part)}.`)
    if (options.has(key)) throw new Error(`The ${key} modifier appears twice.`)

    if (['min', 'max', 'default'].includes(key) !== (value !== undefined)) {
      throw new Error(
        `Use ${['min', 'max', 'default'].includes(key) ? `${key}=<value>` : key} for this modifier.`,
      )
    }

    if (kind === 'form' && (key === 'hidden' || key === 'unique')) {
      throw new Error(`Forms do not accept the ${key} modifier.`)
    }

    if (kind === 'job' && (key === 'hidden' || key === 'unique')) {
      throw new Error(`Jobs do not accept the ${key} modifier.`)
    }

    if (kind === 'channel' && (key === 'hidden' || key === 'unique')) {
      throw new Error(`Channels do not accept the ${key} modifier.`)
    }

    if (isReference && key !== 'required' && key !== 'unique') {
      throw new Error(`References do not accept the ${key} modifier.`)
    }

    options.set(key, value)
  }

  const common = {
    argument,
    name,
    required: options.has('required'),
    unique: options.has('unique'),
  }

  if (scalar === undefined) {
    // The parent exists already, so its name stays as written.
    const { className: parent } = generatorName(
      parentName ?? name,
      'model',
      true,
    )

    return { ...common, inputName: `${name}Id`, type: 'references', parent }
  }

  const min = limit(scalar, options.get('min'))
  const max = limit(scalar, options.get('max'))

  if (max === 0 && (scalar === 'string' || scalar === 'text')) {
    throw new Error('The maximum text length must be at least 1.')
  }

  if (min !== undefined && max !== undefined && min > max) {
    throw new Error('The minimum must be at most the maximum.')
  }

  const rawDefault = options.get('default')

  if (kind !== 'model' && rawDefault !== undefined && common.required) {
    throw new Error('Omit required when a field has a default.')
  }

  const defaultValue =
    rawDefault === undefined ? undefined : parseDefault(scalar, rawDefault)

  if (
    common.required &&
    typeof defaultValue === 'string' &&
    defaultValue.trim() === ''
  ) {
    throw new Error('A required field cannot have a blank default.')
  }

  const comparable =
    typeof defaultValue === 'string' ? defaultValue.length : defaultValue

  if (
    typeof comparable === 'number' &&
    (comparable < (min ?? -Infinity) || comparable > (max ?? Infinity))
  ) {
    throw new Error('The default must satisfy min and max.')
  }

  return {
    ...common,
    inputName: name,
    type: scalar,
    min,
    max,
    defaultValue,
    hidden: options.has('hidden'),
  }
}

/** Colons in an ISO time belong to the default value. */
function splitArgument(argument: string): string[] {
  const parts = argument.split(':')

  const date =
    parts[1] === 'datetime'
      ? parts.findIndex(
          (part, index) => index > 1 && part.startsWith('default='),
        )
      : -1

  if (date === -1) return parts

  while (/^\d/.test(parts[date + 1] ?? '')) {
    const [next] = parts.splice(date + 1, 1)
    parts[date] += `:${next}`
  }

  return parts
}

function assignment(input: string): [string, string | undefined] {
  const equals = input.indexOf('=')

  return equals === -1
    ? [input, undefined]
    : [input.slice(0, equals), input.slice(equals + 1)]
}

function limit(
  type: ScalarType,
  input: string | undefined,
): number | undefined {
  if (input === undefined) return undefined
  if (type === 'float') return decimal(input)
  if (type === 'integer') return integer(input)

  if (type === 'string' || type === 'text') {
    const value = integer(input)

    if (value >= 0) return value

    throw new Error('A text length must be zero or greater.')
  }

  throw new Error(`${type} fields do not accept min or max.`)
}

function parseDefault(type: ScalarType, raw: string): FieldValue {
  switch (type) {
    case 'string':
    case 'text':
      return raw
    case 'integer':
      return integer(raw)
    case 'float':
      return decimal(raw)
    case 'boolean':
      if (raw === 'true' || raw === 'false') return raw === 'true'

      throw new Error('Use true or false as the default.')
    case 'datetime': {
      const date = new Date(raw)

      if (Number.isFinite(date.getTime())) return date

      throw new Error('Use a valid date as the default.')
    }
  }
}
