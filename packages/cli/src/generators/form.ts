import { findAppClasses } from '../autoload/app-classes.js'
import { parseFields, type ScalarField } from './fields.js'
import { generatorName, requireAvailable } from './names.js'
import { fieldClass, propertyLines, sample } from './templates.js'
import { FilePlan, type WriteOptions } from './writer.js'

export async function generateFormFiles(
  root: string,
  input: string,
  arguments_: readonly string[],
  options: WriteOptions,
): Promise<void> {
  const name = generatorName(input, 'form')

  const fields = parseFields(arguments_, 'form').filter(
    (field): field is ScalarField => field.type !== 'references',
  )

  requireAvailable(name, findAppClasses(root))

  const form = {
    path: name.path,
    content: `import * as z from 'zod'\n\n${fieldClass(name.className, 'form', fields)}`,
  }

  if (fields.length === 0)
    form.content = fieldClass(name.className, 'form', fields)

  const values = propertyLines(fields, sample, '    ')

  const test = [
    "import { expect, test } from 'vitest'",
    '',
    `test('${name.className} accepts its fields', () => {`,
    ...(values.length === 0
      ? ['  const values = {}']
      : ['  const values = {', ...values, '  }']),
    '',
    `  const form = new ${name.className}(values)`,
    '',
    '  expect(form).toMatchObject(values)',
    '})',
    '',
  ].join('\n')

  const plan = new FilePlan(root, options)

  await plan.collect([
    form,
    { path: `test/forms/${name.stem}_test.ts`, content: test },
  ])

  await plan.write()
}
