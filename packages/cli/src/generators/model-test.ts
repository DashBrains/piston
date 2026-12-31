import { type ParsedField } from './fields.js'
import { literal } from './field-values.js'
import { propertyLines, sample } from './templates.js'

export function modelTest(
  className: string,
  fields: readonly ParsedField[],
): string {
  const title = literal(`${className} stores its fields`)

  const requiredParent = fields.find(
    (field) => field.required && field.type === 'references',
  )

  const required = fields.find((field) => field.required)

  const values = propertyLines(fields, (field) =>
    field.type === 'references' ? 'null' : sample(field),
  )

  const code = ["import { expect, test } from 'vitest'", '']

  const testBody = [
    ...(values.length === 0
      ? ['  const values = {}']
      : ['  const values = {', ...values, '  }']),
    `  const record = await ${className}.create(values)`,
    `  const found = await ${className}.find(record.id)`,
    '',
    values.length === 0
      ? '  expect(found.id).toBe(record.id)'
      : '  expect(found).toMatchObject(values)',
  ]

  if (requiredParent === undefined) {
    code.push(`test(${title}, async () => {`, ...testBody, '})', '')
  } else {
    code[0] = "import { test } from 'vitest'"

    code.push(
      '// Create the required parents and pass their IDs to create().',
      `test.todo(${title})`,
      '',
    )
  }

  if (required !== undefined && requiredParent === undefined) {
    const omitted = propertyLines(
      fields.filter((field) => field !== required),
      (field) => (field.type === 'references' ? 'null' : sample(field)),
    )

    const expectation = `  await expect(${className}.create(values)).rejects.toThrow`

    code.push(
      `test('rejects a record without a required field', async () => {`,
      ...(omitted.length === 0
        ? ['  const values = {}']
        : ['  const values = {', ...omitted, '  }']),
      '',
      '  // @ts-expect-error This test omits a required field.',
      ...(`${expectation}(RecordInvalid)`.length <= 80
        ? [`${expectation}(RecordInvalid)`]
        : [`${expectation}(`, '    RecordInvalid,', '  )']),
      '})',
      '',
    )
  }

  return code.join('\n')
}
