import { pluralName, resourceName } from '@pistonjs/core/names'
import {
  type AppClasses,
  findAppClasses,
  findFactories,
} from '../autoload/app-classes.js'
import { controllerBase } from './controller.js'
import { type ParsedField, parseFields } from './fields.js'
import { type ModelOptions, modelFiles, writeModelPlan } from './model.js'
import {
  type GeneratorName,
  generatorName,
  modelName,
  requireGeneratedNames,
} from './names.js'
import { resourceFiles } from './resource.js'
import { planRoutes } from './routes-file.js'
import { scaffoldFiles } from './scaffold/index.js'
import { FilePlan, type GeneratedFile } from './writer.js'

export interface ModelController {
  readonly model: GeneratorName
  readonly controller: GeneratorName
  readonly resource: string
  readonly base: string
  readonly fields: readonly ParsedField[]
  readonly factories: AppClasses
}

export function generateResourceFiles(
  root: string,
  name: string,
  args: readonly string[],
  options: ModelOptions,
): Promise<void> {
  return generate(root, name, args, options, resourceFiles)
}

export function generateScaffoldFiles(
  root: string,
  name: string,
  args: readonly string[],
  options: ModelOptions,
): Promise<void> {
  return generate(root, name, args, options, scaffoldFiles)
}

async function generate(
  root: string,
  input: string,
  args: readonly string[],
  options: ModelOptions,
  controllerFiles: (
    subject: ModelController,
  ) => readonly [GeneratedFile, ...GeneratedFile[]],
): Promise<void> {
  const model = modelName(input, options['force-plural'])
  const controller = generatorName(pluralName(model.stem), 'controller')
  const fields = parseFields(args, 'model')
  const classes = findAppClasses(root)
  const factories = findFactories(root, classes)

  const source = modelFiles(model, fields, classes, factories)

  const [controllerFile, ...relatedFiles] = controllerFiles({
    model,
    controller,
    fields,
    factories,
    resource: resourceName(controller.className),
    base: controllerBase(classes),
  })

  const files = [...source, controllerFile, ...relatedFiles]

  requireGeneratedNames(
    files.map(({ path }) => path),
    new Map([...classes, ...factories]),
  )

  const plan = new FilePlan(root, options)
  await plan.collect(files)

  const route = plan.keeps(controllerFile)
    ? undefined
    : await planRoutes(root, [
        { method: 'resources', controller: controller.className },
      ])

  if (route?.file !== undefined) await plan.collect([route.file])

  await writeModelPlan(plan, source[0], options)

  if (route?.warning !== undefined) process.stdout.write(`${route.warning}\n`)
}
