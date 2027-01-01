import { type ParsedField } from './fields.js'
import { literal } from './field-values.js'
import { propertyLines, sample } from './templates.js'

export function modelTest(
  className: string,
  fields: readonly ParsedField[],
): string {
  const title = literal(`${className} stores its fields`)
  const factory = `${className}Factory`
  const hasFields = fields.length > 0

  const required =
    fields.find((field) => field.required && field.type !== 'references') ??
    fields.find((field) => field.required)

  const values = propertyLines(fields, (field) => {
    if (field.type !== 'references') return sample(field)
    if (field.required) return `(await ${field.parent}Factory.create()).id`

    return 'null'
  })

  const fileFields = fields.filter((field) => field.type === 'file')
  const passwords = fields.filter((field) => field.type === 'password')

  const plainFields = fields.filter(
    (field) => field.type !== 'file' && field.type !== 'password',
  )

  const assertion = !hasFields
    ? ['  expect(found.id).toBe(record.id)']
    : fileFields.length === 0 && passwords.length === 0
      ? ['  expect(found).toMatchObject(values)']
      : [
          '  expect(found).toMatchObject({',
          ...(passwords.length === 0 && plainFields.length > 0
            ? ['    ...values,']
            : plainFields.map(
                ({ inputName }) => `    ${inputName}: values.${inputName},`,
              )),
          ...fileFields.map(
            ({ inputName }) =>
              `    ${inputName}: { name: values.${inputName}.name, type: values.${inputName}.type, size: values.${inputName}.size },`,
          ),
          ...(plainFields.length === 0 && fileFields.length === 0
            ? ['    id: record.id,']
            : []),
          '  })',
          ...passwords.map(
            ({ inputName, required }) =>
              `  expect(await found.${inputName}${required ? '.' : '?.'}matches(values.${inputName})).toBe(true)`,
          ),
        ]

  const code = [
    "import { expect, test } from 'vitest'",
    '',
    `test(${title}, async () => {`,
    ...(hasFields ? ['  const values = {', ...values, '  }', ''] : []),
    `  const record = await ${factory}.create(${hasFields ? 'values' : ''})`,
    `  const found = await ${className}.find(record.id)`,
    '',
    ...assertion,
    '})',
    '',
  ]

  if (required !== undefined) {
    code.push(
      "test('rejects a record without a required field', async () => {",
      '  await expect(',
      `    ${factory}.create({`,
      '      // @ts-expect-error This test clears a required field.',
      `      ${required.inputName}: null,`,
      '    }),',
      '  ).rejects.toThrow(RecordInvalid)',
      '})',
      '',
    )
  }

  return code.join('\n')
}
