import { snakeCase } from '@pistonjs/core/names'
import { requireApplication, storagePackage } from '../application-packages.js'
import {
  type AppClasses,
  factoriesDirectory,
  findAppClasses,
  findFactories,
} from '../autoload/app-classes.js'
import { planMigration } from '../migrations/generate.js'
import { modelFactory } from './factory.js'
import { parseFields, type ParsedField } from './fields.js'
import { modelTest } from './model-test.js'
import {
  modelName,
  type GeneratorName,
  requireGeneratedNames,
} from './names.js'
import { fieldClass } from './templates.js'
import { FilePlan, type GeneratedFile, type WriteOptions } from './writer.js'

export interface ModelOptions extends WriteOptions {
  readonly 'no-migration'?: boolean | undefined
  readonly 'force-plural'?: boolean | undefined
}

export async function generateModelFiles(
  root: string,
  input: string,
  arguments_: readonly string[],
  options: ModelOptions,
): Promise<void> {
  const name = modelName(input, options['force-plural'])
  const fields = parseFields(arguments_, 'model-command')
  requireStorageForFiles(root, fields)
  const classes = findAppClasses(root)
  const factories = findFactories(root, classes)
  const files = modelFiles(name, fields, classes, factories)

  requireGeneratedNames(
    files.map(({ path }) => path),
    new Map([...classes, ...factories]),
  )

  const plan = new FilePlan(root, options)
  await plan.collect(files)
  await writeModelPlan(plan, [files[0]], options)
}

export function requireStorageForFiles(
  root: string,
  fields: readonly ParsedField[],
): void {
  if (fields.some((field) => field.type === 'file')) {
    requireApplication(root, storagePackage)
  }
}

export function modelFiles(
  name: GeneratorName,
  fields: readonly ParsedField[],
  classes: AppClasses,
  factories: AppClasses,
): readonly [GeneratedFile, GeneratedFile, GeneratedFile] {
  for (const field of fields) {
    if (field.type !== 'references') continue

    const parent = classes.get(field.parent)
    const argument = JSON.stringify(field.argument)

    if (
      !parent?.startsWith('app/models/') ||
      field.parent === 'ApplicationModel' ||
      field.parent === name.className
    ) {
      throw new Error(
        `${argument}: Define the parent model ${field.parent} in app/models first.`,
      )
    }

    const factory = `${field.parent}Factory`

    if (field.required && !factories.has(factory)) {
      throw new Error(
        `${argument}: Define ${factory} in ${factoriesDirectory}/${snakeCase(field.parent)}_factory.ts first.`,
      )
    }
  }

  const model = {
    path: name.path,
    content: fieldClass(name.className, 'model', fields),
  }

  return [
    model,
    {
      path: `test/models/${name.stem}_test.ts`,
      content: modelTest(name.className, fields),
    },
    modelFactory(name, fields),
  ]
}

export async function writeModelPlan(
  plan: FilePlan,
  models: readonly GeneratedFile[],
  options: ModelOptions,
): Promise<void> {
  const staged = models.filter((model) => !plan.keeps(model))

  const migration =
    options['no-migration'] || staged.length === 0
      ? undefined
      : await planMigration(plan.root, { staged })

  if (migration !== undefined) {
    const { path, content, previous } = migration.schema
    const { migration: sql } = migration

    await plan.collect([
      {
        path: sql.path,
        content: sql.content,
        edit: { verb: 'update', previous: sql.previous },
      },
      { path, content, edit: { verb: 'update', previous } },
    ])
  }

  await plan.write()

  if (migration !== undefined) {
    for (const part of migration.deleted) {
      process.stdout.write(`The migration deletes the ${part} with its data.\n`)
    }

    if (!options['dry-run']) {
      process.stdout.write(
        'Run piston db migrate to apply the new migration.\n',
      )
    }
  }
}
