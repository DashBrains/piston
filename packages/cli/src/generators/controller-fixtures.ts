import { literal } from './field-values.js'
import { type ParsedField } from './fields.js'
import { type ModelController } from './model-controller.js'
import { propertyLines, sample } from './templates.js'

export function createRecord({ model }: ModelController): string {
  return `  const record = await ${model.className}Factory.create()`
}

/** Leaves out an optional parent that has no factory yet. */
export function testedFields({
  fields,
  factories,
}: ModelController): ParsedField[] {
  return fields.filter(
    (field) =>
      field.type !== 'references' || factories.has(`${field.parent}Factory`),
  )
}

export function inputLines(
  subject: ModelController,
  transport: 'form' | 'json',
): string[] {
  const fields = testedFields(subject)

  if (fields.length === 0) return ['  const input = {}']

  return [
    '  const input = {',
    ...propertyLines(fields, (field) => {
      if (field.type === 'references')
        return `(await ${field.parent}Factory.create()).id`

      const value = sample(field)

      return transport === 'json' && field.type === 'datetime'
        ? `${value}.toISOString()`
        : value
    }),
    '  }',
  ]
}

export function testCase(title: string, body: readonly string[]): string {
  return [`test(${literal(title)}, async () => {`, ...body, '})', ''].join('\n')
}
