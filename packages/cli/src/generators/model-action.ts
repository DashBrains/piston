import { literal } from './field-values.js'
import { type ParsedField } from './fields.js'
import { callLine } from './template-layout.js'

export function permit(
  model: string,
  fields: readonly ParsedField[],
): string[] {
  if (fields.length === 0) return []

  return callLine('    const input = await this.params.permit', [
    model,
    ...fields.map(({ inputName }) => literal(inputName)),
  ])
}

export function visible(field: ParsedField): boolean {
  return field.type === 'references' || !field.hidden
}
