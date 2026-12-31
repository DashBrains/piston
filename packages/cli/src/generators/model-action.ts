import { literal } from './field-values.js'
import { type ParsedField } from './fields.js'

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
