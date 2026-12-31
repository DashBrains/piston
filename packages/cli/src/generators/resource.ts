import { controllerFile } from './controller.js'
import {
  createRecord,
  inputLines,
  testCase,
  testedFields,
} from './controller-fixtures.js'
import { literal } from './field-values.js'
import { permit, visible } from './model-action.js'
import { type ModelController } from './model-controller.js'
import { callLine } from './template-layout.js'
import { type GeneratedFile } from './writer.js'

export function resourceFiles(
  subject: ModelController,
): readonly [GeneratedFile, GeneratedFile] {
  const {
    model: { className: model },
    controller,
    base,
    fields,
  } = subject

  const input = fields.length === 0 ? '{}' : 'input'
  const updateInput = permit('record', fields)

  return [
    controllerFile(controller, base, [
      `  async index() {
    return await ${model}.order('createdAt', 'desc')
  }`,
      [
        '  async create() {',
        ...permit(model, fields),
        ...(fields.length === 0 ? [] : ['']),
        `    return await ${model}.create(${input})`,
        '  }',
      ].join('\n'),
      `  async show() {
    return await ${model}.find(this.params.id)
  }`,
      [
        '  async update() {',
        `    const record = await ${model}.find(this.params.id)`,
        ...(updateInput.length === 0 ? [] : ['', ...updateInput, '']),
        `    await record.update(${input})`,
        '',
        '    return record',
        '  }',
      ].join('\n'),
      `  async destroy() {
    const record = await ${model}.find(this.params.id)
    await record.destroy()
  }`,
    ]),
    {
      path: `test/controllers/${controller.stem}_test.ts`,
      content: resourceTest(subject),
    },
  ]
}

function resourceTest(subject: ModelController): string {
  const {
    resource,
    model: { className: model },
  } = subject

  const expectFields = testedFields(subject)
    .filter(visible)
    .map(({ inputName }) => `    ${inputName}: input.${inputName},`)

  const expected = (id: string): string[] =>
    expectFields.length === 0
      ? [`  expect(await response.json()).toMatchObject({ id: ${id} })`]
      : [
          '  expect(await response.json()).toMatchObject({',
          `    id: ${id},`,
          ...expectFields,
          '  })',
        ]

  return [
    "import { expect, test } from 'vitest'",
    '',
    `const collection = ${literal(`/${resource}`)}`,
    '',
    testCase('the index returns records as JSON', [
      createRecord(subject),
      '',
      '  const response = await request.json.get(collection)',
      '',
      '  expect(response.status).toBe(200)',
      '  expect(await response.json()).toMatchObject([{ id: record.id }])',
    ]),
    testCase('a record can be fetched as JSON', [
      createRecord(subject),
      '',
      '  const response = await request.json.get(`${collection}/${record.id}`)',
      '',
      '  expect(response.status).toBe(200)',
      '  expect(await response.json()).toMatchObject({ id: record.id })',
    ]),
    testCase('a JSON request creates a record', [
      ...inputLines(subject, 'json'),
      '',
      '  const response = await request.json.post(collection, input)',
      `  const record = await ${model}.order('id', 'desc').first()`,
      '',
      '  expect(response.status).toBe(201)',
      '  expect(record).not.toBeNull()',
      '',
      ...expected('record?.id'),
    ]),
    testCase('a JSON request updates a record', [
      createRecord(subject),
      '',
      ...inputLines(subject, 'json'),
      '',
      ...callLine('  const response = await request.json.patch', [
        '`${collection}/${record.id}`',
        'input',
      ]),
      '',
      '  expect(response.status).toBe(200)',
      '',
      ...expected('record.id'),
    ]),
    testCase('a JSON request deletes a record', [
      createRecord(subject),
      '',
      ...callLine('  const response = await request.json.delete', [
        '`${collection}/${record.id}`',
      ]),
      '',
      '  expect(response.status).toBe(204)',
      '',
      ...callLine(`  await expect(${model}.find(record.id)).rejects.toThrow`, [
        'RecordNotFound',
      ]),
    ]),
    testCase('the resource has no edit page', [
      '  const response = await request.get(`${collection}/1/edit`)',
      '',
      '  expect(response.status).toBe(404)',
    ]),
  ].join('\n')
}
