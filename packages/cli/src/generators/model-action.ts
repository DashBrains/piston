import { Controller } from '@pistonjs/core'
import { snakeCase } from '@pistonjs/core/names'
import { literal } from './field-values.js'
import { type FileField, type ParsedField } from './fields.js'

const reservedActions = new Set([
  'index',
  'new',
  'create',
  'show',
  'edit',
  'update',
  'destroy',
  'c',
])

export interface DownloadAction {
  readonly field: FileField
  readonly action: string
  readonly segment: string
}

export function permit(
  model: string,
  fields: readonly ParsedField[],
): string[] {
  if (fields.length === 0) return []

  const args = [model, ...fields.map(({ inputName }) => literal(inputName))]

  return [`    const input = await this.params.permit(${args.join(', ')})`]
}

export function visible(field: ParsedField): boolean {
  return field.type === 'references' || !field.hidden
}

export function isPublicImage(field: FileField): boolean {
  return (
    field.public &&
    field.mime !== undefined &&
    field.mime.every(
      (type) => type.startsWith('image/') && type !== 'image/svg+xml',
    )
  )
}

export function downloadActions(
  fields: readonly ParsedField[],
): DownloadAction[] {
  const privateFiles = fields.filter(
    (field): field is FileField =>
      field.type === 'file' && !field.public && !field.hidden,
  )

  const taken = new Set(reservedActions)

  for (const field of privateFiles) {
    if (!taken.has(field.name) && !(field.name in Controller.prototype)) {
      taken.add(field.name)
    }
  }

  const assigned = new Set<string>()

  return privateFiles.map((field) => {
    let action = field.name

    while (
      assigned.has(action) ||
      reservedActions.has(action) ||
      action in Controller.prototype ||
      (action !== field.name && taken.has(action))
    ) {
      action = `${action}File`
    }

    assigned.add(action)

    return { field, action, segment: snakeCase(action) }
  })
}
