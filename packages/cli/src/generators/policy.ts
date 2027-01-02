import type * as DatabaseSchema from '@pistonjs/database/schema'
import { databasePackage, requireApplication } from '../application-packages.js'
import { findAppClasses, findFactories } from '../autoload/app-classes.js'
import { loadApplicationClasses, runInNode } from '../run-in-node.js'
import { literal } from './field-values.js'
import { generatorName, requireGeneratedNames } from './names.js'
import { FilePlan, type GeneratedFile, type WriteOptions } from './writer.js'

const applicationPolicy: GeneratedFile = {
  path: 'app/policies/application_policy.ts',
  content: 'export abstract class ApplicationPolicy extends Policy<User> {}\n',
}

const missingUser =
  'No User model exists in app/models/. Run piston generate auth first.'

export async function generatePolicyFiles(
  root: string,
  input: string,
  options: WriteOptions,
): Promise<void> {
  const model = generatorName(input, 'model', true).className
  const classes = findAppClasses(root)

  if (!classes.get(model)?.startsWith('app/models/')) {
    throw new Error(
      model === 'User'
        ? missingUser
        : `No model named ${model} exists in app/models/.`,
    )
  }

  if (!classes.get('User')?.startsWith('app/models/')) {
    throw new Error(missingUser)
  }

  requireApplication(root, databasePackage)

  const name = generatorName(model, 'policy')
  const base = classes.has('ApplicationPolicy') ? [] : [applicationPolicy]
  const factories = findFactories(root, classes)

  requireGeneratedNames(
    [...base.map(({ path }) => path), name.path],
    new Map([...classes, ...factories]),
  )

  for (const factory of new Set(['UserFactory', `${model}Factory`])) {
    if (!factories.has(factory)) {
      throw new Error(
        `Define ${factory} in test/factories/ before generating the policy.`,
      )
    }
  }

  // Read the models even if --force needs to replace a broken policy file.
  const draft = {
    path: name.path,
    content: renderPolicy(name.className, model),
  }

  const key = await ownershipKey(root, model, [...base, draft])

  const plan = new FilePlan(root, options)

  await plan.collect([
    ...base,
    { ...draft, content: renderPolicy(name.className, model, key) },
    {
      path: `test/policies/${name.stem}_test.ts`,
      content: renderTest(name.className, model, key),
    },
  ])

  await plan.write()
}

function ownershipKey(
  root: string,
  name: string,
  staged: readonly GeneratedFile[],
): Promise<string | undefined> {
  return runInNode(root, { routes: false, staged }, async (server) => {
    const classes = await loadApplicationClasses(server)

    const { isModelWithFields, foreignKeysTo } = (await server.ssrLoadModule(
      '@pistonjs/database/schema',
    )) as typeof DatabaseSchema

    const user = classes.User
    const model = classes[name]

    if (!isModelWithFields(user)) throw new Error(missingUser)

    if (!isModelWithFields(model)) {
      throw new Error(`${name} must be a model defined with fields().`)
    }

    // A user who belongs to another user, such as who invited them, is not
    // owned by that user.
    if (model === user) return undefined

    const keys = foreignKeysTo(model, user)

    return keys.length === 1 ? keys[0] : undefined
  })
}

function renderPolicy(name: string, model: string, key?: string): string {
  const field = key === undefined ? undefined : propertyKey(key)

  return [
    `export class ${name} extends ApplicationPolicy {`,
    '  create(): boolean {',
    `    return ${field !== undefined}`,
    '  }',
    '',
    `  update(record: ${model}): boolean {`,
    ...(field === undefined
      ? ['    void record', '    return false']
      : [
          `    return record${field === key ? `.${field}` : `[${field}]`} === this.user.id`,
        ]),
    '  }',
    '',
    `  destroy(record: ${model}): boolean {`,
    ...(field === undefined
      ? ['    void record', '    return false']
      : ['    return this.update(record)']),
    '  }',
    '}',
    '',
  ].join('\n')
}

function renderTest(
  name: string,
  model: string,
  key: string | undefined,
): string {
  const ownsRecord = key !== undefined

  const title = ownsRecord
    ? 'allows creation and only the owner to edit or delete'
    : 'denies creating, editing and deleting'

  const values = key === undefined ? '' : `{ ${propertyKey(key)}: user.id }`

  return [
    "import { expect, test } from 'vitest'",
    '',
    `test('${name} ${title}', async () => {`,
    '  const user = await UserFactory.create()',
    `  const record = await ${model}Factory.create(${values})`,
    `  const policy = new ${name}(user)`,
    ...(ownsRecord
      ? [`  const otherPolicy = new ${name}(await UserFactory.create())`]
      : []),
    '',
    `  expect(policy.create()).toBe(${ownsRecord})`,
    `  expect(policy.update(record)).toBe(${ownsRecord})`,
    `  expect(policy.destroy(record)).toBe(${ownsRecord})`,
    ...(ownsRecord
      ? [
          '  expect(otherPolicy.update(record)).toBe(false)',
          '  expect(otherPolicy.destroy(record)).toBe(false)',
        ]
      : []),
    '})',
    '',
  ].join('\n')
}

function propertyKey(key: string): string {
  return /^[a-z_$][\w$]*$/i.test(key) ? key : literal(key)
}
