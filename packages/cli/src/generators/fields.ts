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
type FieldContext = 'model-command' | 'model' | 'form' | 'job' | 'channel'
export type FileMax = number | `${number}kb` | `${number}mb`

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

export interface FileField extends Field {
  readonly type: 'file'
  readonly max: FileMax | undefined
  readonly maxBytes: number | undefined
  readonly mime: readonly string[] | undefined
  readonly public: boolean
  readonly hidden: boolean
}

export interface PasswordField extends Field {
  readonly type: 'password'
  readonly hidden: true
  readonly min: number | undefined
  readonly max: number | undefined
}

export interface ReferenceField extends Field {
  readonly type: 'references'
  readonly parent: string
}

export type ValueField = ScalarField | FileField | PasswordField
export type ParsedField = ValueField | ReferenceField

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
    'signedToken',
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
  'public',
  'mime',
])

const valueModifiers = new Set(['min', 'max', 'default', 'mime'])

const mimeTypePattern =
  /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i

export function parseFields(
  args: readonly string[],
  kind: FieldContext,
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

function parseField(argument: string, kind: FieldContext): ParsedField {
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
  const isFile = type === 'file' && parentName === undefined

  const modelCommand = kind === 'model-command'

  const isPassword =
    modelCommand && type === 'password' && parentName === undefined

  const scalar = scalarTypes.find((value) => value === type)

  if (
    !isReference &&
    !isFile &&
    !isPassword &&
    (scalar === undefined || parentName !== undefined)
  ) {
    const choices =
      kind === 'model' || modelCommand
        ? `${scalarTypes.join(', ')}${modelCommand ? ', password' : ''}, file, ${referenceTypes.join(' or ')}`
        : kind === 'form'
          ? `${scalarTypes.join(', ')} or file`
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

  if (kind === 'job' && isFile) {
    throw new Error(
      'Jobs do not accept files. Store the file first and pass the record id or bucket key instead.',
    )
  }

  if (kind === 'channel' && isFile) {
    throw new Error(
      'Channels do not accept files. Upload the file over HTTP and send its id or key instead.',
    )
  }

  const options = new Map<string, string | undefined>()

  for (const part of parts) {
    const [key, value] = assignment(part)

    if (!modifiers.has(key))
      throw new Error(`Unknown modifier ${JSON.stringify(part)}.`)
    if (options.has(key)) throw new Error(`The ${key} modifier appears twice.`)

    if (valueModifiers.has(key) !== (value !== undefined)) {
      throw new Error(
        `Use ${valueModifiers.has(key) ? `${key}=<value>` : key} for this modifier.`,
      )
    }

    if (
      kind === 'form' &&
      (key === 'hidden' || key === 'unique' || key === 'public')
    ) {
      throw new Error(`Forms do not accept the ${key} modifier.`)
    }

    if (
      kind === 'job' &&
      (key === 'hidden' ||
        key === 'unique' ||
        key === 'public' ||
        key === 'mime')
    ) {
      throw new Error(`Jobs do not accept the ${key} modifier.`)
    }

    if (
      kind === 'channel' &&
      (key === 'hidden' ||
        key === 'unique' ||
        key === 'public' ||
        key === 'mime')
    ) {
      throw new Error(`Channels do not accept the ${key} modifier.`)
    }

    if (isReference && key !== 'required' && key !== 'unique') {
      throw new Error(`References do not accept the ${key} modifier.`)
    }

    if (isFile && (key === 'unique' || key === 'min' || key === 'default')) {
      throw new Error(`File fields do not accept the ${key} modifier.`)
    }

    if (isPassword && key !== 'required' && key !== 'min' && key !== 'max') {
      throw new Error(
        `Password fields accept required, min and max. Remove the ${key} modifier.`,
      )
    }

    if (!isFile && (key === 'public' || key === 'mime')) {
      throw new Error(`Only file fields accept the ${key} modifier.`)
    }

    options.set(key, value)
  }

  const common = {
    argument,
    name,
    required: options.has('required'),
    unique: options.has('unique'),
  }

  if (isPassword) {
    const min = textLimit(options.get('min'))
    const max = textLimit(options.get('max'))

    if ((min ?? 8) > (max ?? 128)) {
      throw new Error(
        'The password minimum must be at most the maximum. Set min and max together if you need to change both defaults.',
      )
    }

    return {
      ...common,
      inputName: name,
      type: 'password',
      hidden: true,
      min,
      max,
    }
  }

  if (isFile) {
    const max = parseFileMax(options.get('max'))
    const mime = parseMimeTypes(options.get('mime'))

    return {
      ...common,
      inputName: name,
      type: 'file',
      max: max?.limit,
      maxBytes: max?.bytes,
      mime,
      public: options.has('public'),
      hidden: options.has('hidden'),
    }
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

  if (
    kind !== 'model' &&
    !modelCommand &&
    rawDefault !== undefined &&
    common.required
  ) {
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

  if (type === 'string' || type === 'text') return textLimit(input)

  throw new Error(`${type} fields do not accept min or max.`)
}

function textLimit(input: string | undefined): number | undefined {
  if (input === undefined) return undefined

  const value = integer(input)

  if (value >= 0) return value

  throw new Error('A text length must be zero or greater.')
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

function parseFileMax(
  input: string | undefined,
): { readonly limit: FileMax; readonly bytes: number } | undefined {
  if (input === undefined) return undefined

  const match = /^(\d+)(kb|mb)?$/i.exec(input)

  if (match === null) {
    throw new Error(
      'Use a whole number of bytes, kb or mb for a file maximum, as in max=10mb.',
    )
  }

  const amount = Number(match[1])
  const unit = match[2]?.toLowerCase() as 'kb' | 'mb' | undefined
  const factor = unit === 'mb' ? 1024 ** 2 : unit === 'kb' ? 1024 : 1
  const bytes = amount * factor

  if (!Number.isSafeInteger(bytes) || bytes < 1) {
    throw new Error(
      'A file maximum must be a positive whole number of bytes, kb or mb.',
    )
  }

  return {
    limit: unit === undefined ? bytes : `${amount}${unit}`,
    bytes,
  }
}

function parseMimeTypes(
  input: string | undefined,
): readonly string[] | undefined {
  if (input === undefined) return undefined

  if (input === '') {
    throw new Error(
      'List at least one MIME type, as in mime=image/png,image/jpeg.',
    )
  }

  const types = input.split(',')

  for (const type of types) {
    if (!mimeTypePattern.test(type)) {
      throw new Error(
        `Invalid MIME type ${JSON.stringify(type)}. Use type/subtype, as in mime=image/png,image/jpeg.`,
      )
    }
  }

  return [...new Set(types.map((type) => type.toLowerCase()))]
}
