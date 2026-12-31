import { createRecord, inputLines, testCase } from '../controller-fixtures.js'
import { literal } from '../field-values.js'
import { type ParsedField } from '../fields.js'
import { type ModelController } from '../model-controller.js'
import { callLine } from '../template-layout.js'

export function scaffoldTest(subject: ModelController): string {
  const {
    resource,
    model: { className: model },
    fields,
  } = subject

  const invalid = fields.find(canFail)

  return [
    "import { expect, test } from 'vitest'",
    '',
    `const collection = ${literal(`/${resource}`)}`,
    '',
    testCase('the index links to records', [
      createRecord(subject),
      '',
      '  const response = await request.get(collection)',
      '  const page = await response.text()',
      '',
      '  expect(response.status).toBe(200)',
      '  expect(page).toContain(`href="${collection}/${record.id}"`)',
    ]),
    testCase('the new page renders the form', [
      '  const response = await request.get(`${collection}/new`)',
      '  const page = await response.text()',
      '',
      '  expect(response.status).toBe(200)',
      '  expect(page).toContain(`<form action="${collection}" method="post">`)',
      ...fields.flatMap(({ inputName }) =>
        callLine('  expect(page).toContain', [literal(`name="${inputName}"`)]),
      ),
    ]),
    testCase('a form creates a record and redirects to it', [
      ...inputLines(subject, 'form'),
      '',
      '  const response = await request.post(collection, input)',
      `  const record = await ${model}.order('id', 'desc').first()`,
      '',
      ...(fields.length === 0
        ? ['  expect(record).not.toBeNull()']
        : ['  expect(record).toMatchObject(input)']),
      '  assertRedirect(response, `${collection}/${record?.id}`, 303)',
    ]),
    testCase('the show page links to editing the record', [
      createRecord(subject),
      '',
      '  const response = await request.get(`${collection}/${record.id}`)',
      '  const page = await response.text()',
      '',
      '  expect(response.status).toBe(200)',
      "  expect(page).toContain('<article>')",
      '  expect(page).toContain(`href="${collection}/${record.id}/edit"`)',
    ]),
    testCase('the edit page renders the update form', [
      createRecord(subject),
      '',
      ...callLine('  const response = await request.get', [
        '`${collection}/${record.id}/edit`',
      ]),
      '',
      '  const page = await response.text()',
      '',
      '  expect(response.status).toBe(200)',
      '  expect(page).toContain(`action="${collection}/${record.id}" method="post"`)',
      `  expect(page).toContain('name="_method" value="PATCH"')`,
    ]),
    testCase('an edit form updates the record and redirects to it', [
      createRecord(subject),
      '',
      ...inputLines(subject, 'form'),
      '',
      '  const path = `${collection}/${record.id}`',
      "  const response = await request.post(path, { ...input, _method: 'PATCH' })",
      '',
      '  assertRedirect(response, path, 303)',
      '',
      ...callLine(`  expect(await ${model}.find(record.id)).toMatchObject`, [
        'input',
      ]),
    ]),
    testCase('a delete form removes the record and redirects to the index', [
      createRecord(subject),
      '',
      '  const path = `${collection}/${record.id}`',
      "  const response = await request.post(path, { _method: 'DELETE' })",
      '',
      '  assertRedirect(response, collection, 303)',
      '',
      ...callLine(`  await expect(${model}.find(record.id)).rejects.toThrow`, [
        'RecordNotFound',
      ]),
    ]),
    ...(invalid === undefined ? [] : invalidTests(invalid, subject)),
  ].join('\n')
}

function canFail(field: ParsedField): boolean {
  if (field.required || field.unique) return true
  if (field.type !== 'string' && field.type !== 'text') return true

  return (field.min ?? 0) > 0 || field.max !== undefined
}

function invalidValue(field: ParsedField): string {
  if (field.type !== 'string' && field.type !== 'text') return "'not valid'"
  if ((field.min ?? 0) > 1) return "'x'"
  if (field.max !== undefined && field.max < 1_000)
    return `'x'.repeat(${field.max + 1})`

  if (field.required) return "''"

  // Any text is valid, but a file is not.
  return "new File(['Invalid'], 'invalid.txt')"
}

function invalidTests(field: ParsedField, subject: ModelController): string[] {
  const { inputName } = field
  const model = subject.model.className
  const key = literal(inputName)
  const input = `${inputName}: ${invalidValue(field)}`

  return [
    testCase('an invalid create shows the field error and saves nothing', [
      '  const response = await request.post(collection, {',
      `    ${input},`,
      '  })',
      '',
      ...callLine('  await assertInvalid', ['response', key]),
      `  expect(await ${model}.count()).toBe(0)`,
    ]),
    testCase('an invalid update shows the field error and keeps the record', [
      createRecord(subject),
      '',
      '  const path = `${collection}/${record.id}`',
      '',
      '  const response = await request.post(path, {',
      `    ${input},`,
      "    _method: 'PATCH',",
      '  })',
      '',
      ...callLine('  await assertInvalid', ['response', key]),
      `  expect(await ${model}.find(record.id)).toMatchObject(record)`,
    ]),
  ]
}
