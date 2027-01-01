import { existsSync } from 'node:fs'
import path from 'node:path'
import { pluralName, resourceName } from '@pistonjs/core/names'
import {
  type AppClasses,
  findAppClasses,
  findFactories,
} from '../autoload/app-classes.js'
import { controllerBase } from './controller.js'
import { signInSupportPath } from './controller-test-client.js'
import { type ParsedField, parseFields } from './fields.js'
import { type DownloadAction, downloadActions } from './model-action.js'
import {
  type ModelOptions,
  modelFiles,
  requireStorageForFiles,
  writeModelPlan,
} from './model.js'
import {
  type GeneratorName,
  generatorName,
  modelName,
  requireGeneratedNames,
} from './names.js'
import { resourceFiles } from './resource.js'
import { type RouteAddition, planRoutes } from './routes-file.js'
import { scaffoldFiles } from './scaffold/index.js'
import { FilePlan, type GeneratedFile } from './writer.js'

export interface ModelController {
  readonly model: GeneratorName
  readonly controller: GeneratorName
  readonly resource: string
  readonly base: string
  readonly fields: readonly ParsedField[]
  readonly factories: AppClasses
  readonly signedIn: boolean
}

export function generateResourceFiles(
  root: string,
  name: string,
  args: readonly string[],
  options: ModelOptions,
): Promise<void> {
  return generate(root, name, args, options, resourceFiles, false)
}

export function generateScaffoldFiles(
  root: string,
  name: string,
  args: readonly string[],
  options: ModelOptions,
): Promise<void> {
  return generate(root, name, args, options, scaffoldFiles, true)
}

async function generate(
  root: string,
  input: string,
  args: readonly string[],
  options: ModelOptions,
  controllerFiles: (
    subject: ModelController,
    downloads: readonly DownloadAction[],
  ) => readonly [GeneratedFile, ...GeneratedFile[]],
  withDownloads: boolean,
): Promise<void> {
  const model = modelName(input, options['force-plural'])
  const controller = generatorName(pluralName(model.stem), 'controller')
  const fields = parseFields(args, 'model')
  const downloads = withDownloads ? downloadActions(fields) : []
  requireStorageForFiles(root, fields)
  const classes = findAppClasses(root)
  const factories = findFactories(root, classes)
  const resource = resourceName(controller.className)

  const source = modelFiles(model, fields, classes, factories)

  const [controllerFile, ...relatedFiles] = controllerFiles(
    {
      model,
      controller,
      fields,
      factories,
      resource,
      base: controllerBase(classes),
      signedIn: existsSync(path.join(root, signInSupportPath)),
    },
    downloads,
  )

  const files = [...source, controllerFile, ...relatedFiles]

  requireGeneratedNames(
    files.map(({ path }) => path),
    new Map([...classes, ...factories]),
  )

  const plan = new FilePlan(root, options)
  await plan.collect(files)

  const additions: RouteAddition[] = [
    ...(fields.some((field) => field.type === 'file' && field.public)
      ? [{ method: 'use' as const, middleware: 'publicFiles' as const }]
      : []),
    { method: 'resources', controller: controller.className },
    ...downloads.map(({ action, segment }) => ({
      method: 'get' as const,
      path: `/${resource}/:id/${segment}`,
      controller: controller.className,
      action,
    })),
  ]

  const route = plan.keeps(controllerFile)
    ? undefined
    : await planRoutes(root, additions)

  if (route?.file !== undefined) await plan.collect([route.file])

  await writeModelPlan(plan, [source[0]], options)

  if (route?.warning !== undefined) process.stdout.write(`${route.warning}\n`)
}
