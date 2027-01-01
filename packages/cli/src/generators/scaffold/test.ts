import { controllerTestClient } from '../controller-test-client.js'
import {
  createRecord,
  inputLines,
  testCase,
  testedFields,
} from '../controller-fixtures.js'
import { literal } from '../field-values.js'
import { type FileField, type ParsedField } from '../fields.js'
import { type DownloadAction, isPublicImage, visible } from '../model-action.js'
import { type ModelController } from '../model-controller.js'
import { sample } from '../templates.js'

export function scaffoldTest(
  subject: ModelController,
  downloads: readonly DownloadAction[],
): string {
  const {
    resource,
    model: { className: model },
    fields,
  } = subject

  const invalid = fields.find(canFail)

  const fileFields = fields.filter(
    (field): field is FileField => field.type === 'file',
  )

  const { client, setup } = controllerTestClient(subject.signedIn)
  const hasFiles = fileFields.length > 0
  const optionalFile = fileFields.find((field) => !field.required)

  const publicFiles = fileFields.filter(
    (field) => field.public && visible(field),
  )

  const tested = testedFields(subject)

  const matchInput = (target: string): string[] => {
    if (fields.length === 0) return [`  expect(${target}).not.toBeNull()`]
    if (!hasFiles) return [`  expect(${target}).toMatchObject(input)`]

    return [
      `  expect(${target}).toMatchObject({`,
      ...(tested.length > fileFields.length ? ['    ...input,'] : []),
      ...fileFields.map(
        ({ inputName }) =>
          `    ${inputName}: { name: input.${inputName}.name, type: input.${inputName}.type, size: input.${inputName}.size },`,
      ),
      '  })',
    ]
  }

  return [
    setup,
    '',
    `const collection = ${literal(`/${resource}`)}`,
    '',
    testCase('the index links to records', [
      createRecord(subject),
      '',
      `  const response = await ${client}.get(collection)`,
      '  const page = await response.text()',
      '',
      '  expect(response.status).toBe(200)',
      '  expect(page).toContain(`href="${collection}/${record.id}"`)',
    ]),
    testCase('the new page renders the form', [
      `  const response = await ${client}.get(\`\${collection}/new\`)`,
      '  const page = await response.text()',
      '',
      '  expect(response.status).toBe(200)',
      ...(hasFiles
        ? [
            '',
            '  expect(page).toContain(`<form action="${collection}" method="post" encType="multipart/form-data">`)',
            ...(fields.length > 0 ? [''] : []),
          ]
        : [
            '  expect(page).toContain(`<form action="${collection}" method="post">`)',
          ]),
      ...fields.map(
        ({ inputName }) =>
          `  expect(page).toContain(${literal(`name="${inputName}"`)})`,
      ),
    ]),
    testCase('a form creates a record and redirects to it', [
      ...inputLines(subject, 'form'),
      '',
      `  const response = await ${client}.post(collection, input)`,
      `  const record = await ${model}.order('id', 'desc').first()`,
      '',
      ...matchInput('record'),
      ...(hasFiles ? [''] : []),
      '  assertRedirect(response, `${collection}/${record?.id}`, 303)',
    ]),
    testCase('the show page links to editing the record', [
      createRecord(subject),
      '',
      `  const response = await ${client}.get(\`\${collection}/\${record.id}\`)`,
      '  const page = await response.text()',
      '',
      '  expect(response.status).toBe(200)',
      "  expect(page).toContain('<article>')",
      '  expect(page).toContain(`href="${collection}/${record.id}/edit"`)',
      ...downloads.flatMap(({ segment }) => [
        '',
        `  expect(page).toContain(\`href="\${collection}/\${record.id}/${segment}"\`)`,
      ]),
      ...publicFiles.flatMap((field) => {
        const attribute = isPublicImage(field) ? 'src' : 'href'

        const access = field.required
          ? `record.${field.name}.url()`
          : `record.${field.name}?.url()`

        return [
          '',
          `  expect(page).toContain(\`${attribute}="\${${access}}"\`)`,
        ]
      }),
    ]),
    testCase('the edit page renders the update form', [
      createRecord(subject),
      '',
      `  const response = await ${client}.get(\`\${collection}/\${record.id}/edit\`)`,
      '',
      '  const page = await response.text()',
      '',
      '  expect(response.status).toBe(200)',
      ...(hasFiles
        ? [
            '',
            '  expect(page).toContain(`action="${collection}/${record.id}?_method=PATCH" method="post" encType="multipart/form-data"`)',
          ]
        : [
            '  expect(page).toContain(`action="${collection}/${record.id}" method="post"`)',
            `  expect(page).toContain('name="_method" value="PATCH"')`,
          ]),
    ]),
    testCase('an edit form updates the record and redirects to it', [
      createRecord(subject),
      '',
      ...inputLines(subject, 'form'),
      '',
      '  const path = `${collection}/${record.id}`',
      hasFiles
        ? `  const response = await ${client}.post(\`\${path}?_method=PATCH\`, input)`
        : `  const response = await ${client}.post(path, { ...input, _method: 'PATCH' })`,
      '',
      '  assertRedirect(response, path, 303)',
      '',
      ...(fields.length === 0
        ? [`  expect(await ${model}.find(record.id)).toMatchObject(input)`]
        : matchInput(`await ${model}.find(record.id)`)),
    ]),
    ...(hasFiles
      ? [
          testCase('an edit form without a chosen file keeps the saved file', [
            createRecord(subject),
            '',
            '  const path = `${collection}/${record.id}`',
            '',
            `  const response = await ${client}.post(\`\${path}?_method=PATCH\`, {`,
            ...fileFields.map(
              ({ inputName }) => `    ${inputName}: new File([], ''),`,
            ),
            '  })',
            '',
            '  assertRedirect(response, path, 303)',
            '',
            `  const updated = await ${model}.find(record.id)`,
            ...fileFields.map(({ name, required }) =>
              required
                ? `  expect(updated.${name}.key).toBe(record.${name}.key)`
                : `  expect(updated.${name}?.key).toBe(record.${name}?.key)`,
            ),
          ]),
        ]
      : []),
    ...(optionalFile === undefined
      ? []
      : [
          testCase('an edit form can remove an optional file', [
            createRecord(subject),
            '',
            '  const path = `${collection}/${record.id}`',
            '',
            `  const response = await ${client}.post(\`\${path}?_method=PATCH\`, {`,
            `    ${optionalFile.inputName}: new File([], ''),`,
            `    remove_${optionalFile.inputName}: 'true',`,
            '  })',
            '',
            '  assertRedirect(response, path, 303)',
            '',
            `  expect((await ${model}.find(record.id)).${optionalFile.name}).toBeNull()`,
          ]),
        ]),
    ...downloads.map(({ field, segment }) =>
      testCase(`downloads the ${field.name} file`, [
        `  const uploaded = ${sample(field)}`,
        `  const record = await ${model}Factory.create({ ${field.name}: uploaded })`,
        '',
        `  const response = await ${client}.get(\`\${collection}/\${record.id}/${segment}\`)`,
        '',
        '  expect(response.status).toBe(200)',
        '',
        '  expect(new Uint8Array(await response.arrayBuffer())).toEqual(',
        '    new Uint8Array(await uploaded.arrayBuffer()),',
        '  )',
        ...(field.required
          ? []
          : [
              '',
              `  const empty = await ${model}Factory.create({ ${field.name}: null })`,
              '',
              `  const missing = await ${client}.get(\`\${collection}/\${empty.id}/${segment}\`)`,
              '',
              '  expect(missing.status).toBe(404)',
            ]),
      ]),
    ),
    testCase('a delete form removes the record and redirects to the index', [
      createRecord(subject),
      '',
      '  const path = `${collection}/${record.id}`',
      `  const response = await ${client}.post(path, { _method: 'DELETE' })`,
      '',
      '  assertRedirect(response, collection, 303)',
      '',
      `  await expect(${model}.find(record.id)).rejects.toThrow(RecordNotFound)`,
    ]),
    ...(invalid === undefined ? [] : invalidTests(invalid, subject, client)),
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

function invalidTests(
  field: ParsedField,
  subject: ModelController,
  client: string,
): string[] {
  const { inputName } = field
  const model = subject.model.className
  const key = literal(inputName)
  const input = `${inputName}: ${invalidValue(field)}`

  return [
    testCase('an invalid create shows the field error and saves nothing', [
      `  const response = await ${client}.post(collection, {`,
      `    ${input},`,
      '  })',
      '',
      `  await assertInvalid(response, ${key})`,
      `  expect(await ${model}.count()).toBe(0)`,
    ]),
    testCase('an invalid update shows the field error and keeps the record', [
      createRecord(subject),
      '',
      '  const path = `${collection}/${record.id}`',
      '',
      `  const response = await ${client}.patch(path, {`,
      `    ${input},`,
      '  })',
      '',
      `  await assertInvalid(response, ${key})`,
      `  expect(await ${model}.find(record.id)).toMatchObject(record)`,
    ]),
  ]
}
