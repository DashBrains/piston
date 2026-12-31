import { snakeCase } from '@pistonjs/core/names'
import {
  factoriesDirectory,
  findAppClasses,
  findFactories,
} from '../autoload/app-classes.js'
import { planMigration } from '../migrations/generate.js'
import { modelFactory } from './factory.js'
import { parseFields, type ReferenceField } from './fields.js'
import { modelTest } from './model-test.js'
import { generatorName, requireAvailable } from './names.js'
import { fieldClass } from './templates.js'
import { FilePlan, type WriteOptions } from './writer.js'

interface ModelOptions extends WriteOptions {
  readonly 'no-migration'?: boolean | undefined
}

export async function generateModelFiles(
  root: string,
  input: string,
  arguments_: readonly string[],
  options: ModelOptions,
): Promise<void> {
  const name = generatorName(input, 'model')
  const fields = parseFields(arguments_, 'model')
  const classes = findAppClasses(root)
  requireAvailable(name, classes)

  for (const field of fields) {
    if (field.type !== 'references') continue

    const parent = classes.get(field.parent)

    if (
      parent?.startsWith('app/models/') &&
      field.parent !== 'ApplicationModel' &&
      field.parent !== name.className
    )
      continue

    throw new Error(
      `${JSON.stringify(field.argument)}: Define the parent model ${field.parent} in app/models first.`,
    )
  }

  const requiredReferences = fields.filter(
    (field): field is ReferenceField =>
      field.type === 'references' && field.required,
  )

  if (requiredReferences.length > 0) {
    const factories = findFactories(root, classes)

    for (const field of requiredReferences) {
      const factoryName = `${field.parent}Factory`

      if (factories.has(factoryName)) continue

      const file = `${factoriesDirectory}/${snakeCase(field.parent)}_factory.ts`

      throw new Error(
        `${JSON.stringify(field.argument)}: Define ${factoryName} in ${file} first.`,
      )
    }
  }

  const model = {
    path: name.path,
    content: fieldClass(name.className, 'model', fields),
  }

  const plan = new FilePlan(root, options)

  await plan.collect([
    model,
    {
      path: `test/models/${name.stem}_test.ts`,
      content: modelTest(name.className, fields),
    },
    modelFactory(name, fields),
  ])

  const migration =
    options['no-migration'] || plan.keeps(model)
      ? undefined
      : await planMigration(root, { staged: model })

  if (migration !== undefined) {
    const { path, content, previous } = migration.schema

    await plan.collect([
      migration.migration,
      { path, content, edit: { verb: 'update', previous } },
    ])
  }

  await plan.write()

  if (migration !== undefined) {
    for (const part of migration.deleted) {
      process.stdout.write(`The migration deletes the ${part} with its data.\n`)
    }

    process.stdout.write('Run piston db migrate to apply the new migration.\n')
  }
}
