import { type AppClasses, findAppClasses } from '../autoload/app-classes.js'
import { classesFile, loadedClassesFile } from '../autoload/generated-files.js'
import { readObjectClasses } from '../autoload/objects.js'
import { explainLoadError, runInNode } from '../run-in-node.js'
import { requireGeneratedNames } from './names.js'
import { planDailyJob } from './schedule-file.js'
import { FilePlan, type GeneratedFile, type WriteOptions } from './writer.js'

const applicationJobPath = 'app/jobs/application_job.ts'
const applicationJobContent = 'export class ApplicationJob extends Job {}\n'
const jobName = 'CleanUpFilesJob'
const jobPath = 'app/jobs/clean_up_files_job.ts'
const testPath = 'test/jobs/clean_up_files_job_test.ts'

const testContent = [
  "import { test } from 'vitest'",
  '',
  `test('${jobName} runs', async () => {`,
  `  await ${jobName}.later()`,
  `  assertEnqueued(${jobName})`,
  '  await runJobs()',
  '})',
  '',
].join('\n')

export async function generateFileCleanupFiles(
  root: string,
  options: WriteOptions,
): Promise<void> {
  const classes = findAppClasses(root)
  const models = await findFileModels(root, classes)

  if (models.length === 0) {
    process.stdout.write('No models in app/models have file fields.\n')

    return
  }

  const job: GeneratedFile = {
    path: jobPath,
    content: [
      `export class ${jobName} extends ApplicationJob {`,
      '  async perform(): Promise<void> {',
      ...models.map((model) => `    await removeUnusedFiles(${model})`),
      '  }',
      '}',
      '',
    ].join('\n'),
  }

  const files: GeneratedFile[] = [
    ...(classes.has('ApplicationJob')
      ? []
      : [{ path: applicationJobPath, content: applicationJobContent }]),
    job,
    { path: testPath, content: testContent },
  ]

  requireGeneratedNames(
    files.map(({ path }) => path),
    classes,
  )

  const plan = new FilePlan(root, options)
  await plan.collect(files)

  const scheduleEdit = plan.keeps(job)
    ? undefined
    : await planDailyJob(root, jobName)

  if (scheduleEdit?.file !== undefined) await plan.collect([scheduleEdit.file])

  await plan.write()

  if (scheduleEdit?.warning !== undefined) {
    process.stdout.write(`${scheduleEdit.warning}\n`)
  }
}

async function findFileModels(
  root: string,
  appClasses: AppClasses,
): Promise<string[]> {
  return runInNode(root, { routes: false }, async (server) => {
    const resolvedRoot = server.config.root
    const objectNames = [...readObjectClasses(resolvedRoot).keys()]

    try {
      await server.ssrLoadModule(`/${classesFile}`, { fixStacktrace: true })
    } catch (cause) {
      throw new Error(explainLoadError(cause, resolvedRoot), { cause })
    }

    const classes: Readonly<Record<string, unknown>> =
      await server.ssrLoadModule(`/${loadedClassesFile}`)

    const { Model } = (await server.ssrLoadModule('@pistonjs/database')) as {
      Model: abstract new (...args: never[]) => object
    }

    const { file } = (await server.ssrLoadModule(
      '@pistonjs/storage/fields',
    )) as { file: () => object }

    const FileField = file().constructor
    const objectModels = new Set<unknown>()

    for (const objectName of objectNames) {
      const object = classes[objectName]

      if (typeof object !== 'function') continue

      const declared: unknown = Reflect.get(object, 'models')

      if (Array.isArray(declared)) {
        for (const model of declared) objectModels.add(model)
      }
    }

    const models: string[] = []

    for (const [name, value] of Object.entries(classes)) {
      if (!appClasses.get(name)?.startsWith('app/models/')) continue
      if (typeof value !== 'function' || !(value.prototype instanceof Model))
        continue
      if (objectModels.has(value)) continue

      const definedFields: unknown = Reflect.get(value, 'definedFields')

      if (
        typeof definedFields !== 'object' ||
        definedFields === null ||
        !Object.values(definedFields).some(
          (field) => field instanceof FileField,
        )
      ) {
        continue
      }

      models.push(name)
    }

    return models.sort()
  })
}
