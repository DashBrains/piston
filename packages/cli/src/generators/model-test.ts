import { type ParsedField } from './fields.js'
import { literal } from './field-values.js'
import { sample } from './templates.js'

export function modelTest(
  className: string,
  fields: readonly ParsedField[],
): string {
  const title = literal(`${className} stores its fields`)
  const factoryName = `${className}Factory`

  const required =
    fields.find((field) => field.required && field.type !== 'references') ??
    fields.find((field) => field.required)

  const header = `test(${title}, async () => {`
  const longHeader = header.length > 80
  const bodyIndent = longHeader ? '  ' : ''

  const valueIndent = `${bodyIndent}    `

  const values = fields.map((field) => {
    const key = `${valueIndent}${field.inputName}:`

    if (field.type === 'references' && field.required) {
      const parent = `(await ${field.parent}Factory.create())`
      const inline = `${key} ${parent}.id,`

      if (inline.length <= 80) return inline

      return `${key} ${parent}\n${valueIndent}  .id,`
    }

    const expression = field.type === 'references' ? 'null' : sample(field)
    const inline = `${key} ${expression},`

    if (inline.length <= 80) return inline

    return `${key}\n${valueIndent}  ${expression},`
  })

  const code = ["import { expect, test } from 'vitest'", '']
  const argument = values.length === 0 ? '' : 'values'
  const createLine = `${bodyIndent}  const record = await ${factoryName}.create(${argument})`

  const create =
    createLine.length <= 80
      ? [createLine]
      : [
          `${bodyIndent}  const record =`,
          `${bodyIndent}    await ${factoryName}.create(${argument})`,
          '',
        ]

  const body =
    values.length === 0
      ? [
          ...create,
          `${bodyIndent}  const found = await ${className}.find(record.id)`,
          '',
          `${bodyIndent}  expect(found.id).toBe(record.id)`,
        ]
      : [
          `${bodyIndent}  const values = {`,
          ...values,
          `${bodyIndent}  }`,
          '',
          ...create,
          `${bodyIndent}  const found = await ${className}.find(record.id)`,
          '',
          `${bodyIndent}  expect(found).toMatchObject(values)`,
        ]

  code.push(
    ...(longHeader ? ['test(', `  ${title},`, '  async () => {'] : [header]),
    ...body,
    ...(longHeader ? ['  },', ')'] : ['})']),
    '',
  )

  if (required !== undefined) {
    const comment = '// @ts-expect-error This test clears a required field.'
    const inline = `    ${factoryName}.create({ ${required.inputName}: null }),`

    const call =
      inline.length <= 80
        ? [`    ${comment}`, inline]
        : [
            `    ${factoryName}.create({`,
            `      ${comment}`,
            `      ${required.inputName}: null,`,
            '    }),',
          ]

    code.push(
      `test('rejects a record without a required field', async () => {`,
      '  await expect(',
      ...call,
      '  ).rejects.toThrow(RecordInvalid)',
      '})',
      '',
    )
  }

  return code.join('\n')
}
