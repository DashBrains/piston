import { findAppClasses } from '../autoload/app-classes.js'
import { parseFields, type ScalarField } from './fields.js'
import { generatorName, requireAvailable } from './names.js'
import { fieldClass, propertyLines, sample } from './templates.js'
import { FilePlan, type GeneratedFile, type WriteOptions } from './writer.js'

const applicationJobPath = 'app/jobs/application_job.ts'
const applicationJobContent = 'export class ApplicationJob extends Job {}\n'

export async function generateJobFiles(
  root: string,
  input: string,
  arguments_: readonly string[],
  options: WriteOptions,
): Promise<void> {
  const name = generatorName(input, 'job')

  const fields = parseFields(arguments_, 'job').filter(
    (field): field is ScalarField =>
      field.type !== 'references' && field.type !== 'file',
  )

  const classes = findAppClasses(root)
  requireAvailable(name, classes)

  const body = fieldClass(name.className, 'job', fields)

  const job: GeneratedFile = {
    path: name.path,
    content: fields.length === 0 ? body : `import * as z from 'zod'\n\n${body}`,
  }

  const values = propertyLines(fields, (field) => sample(field, 'job'))

  const test = [
    "import { test } from 'vitest'",
    '',
    `test('${name.className} runs', async () => {`,
    ...(values.length === 0
      ? [
          `  await ${name.className}.later()`,
          `  assertEnqueued(${name.className})`,
          '  await runJobs()',
        ]
      : [
          '  const args = {',
          ...values,
          '  }',
          '',
          `  await ${name.className}.later(args)`,
          `  assertEnqueued(${name.className}, args)`,
          '  await runJobs()',
        ]),
    '})',
    '',
  ].join('\n')

  const files: GeneratedFile[] = [
    ...(classes.has('ApplicationJob')
      ? []
      : [{ path: applicationJobPath, content: applicationJobContent }]),
    job,
    { path: `test/jobs/${name.stem}_test.ts`, content: test },
  ]

  const plan = new FilePlan(root, options)
  await plan.collect(files)
  await plan.write()
}
