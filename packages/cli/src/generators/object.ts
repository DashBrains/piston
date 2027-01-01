import { snakeCase } from '@pistonjs/core/names'
import { appNameOf, findAppClasses } from '../autoload/app-classes.js'
import { generatorName, requireAvailable } from './names.js'
import { FilePlan, type GeneratedFile, type WriteOptions } from './writer.js'

const applicationObjectPath = 'app/objects/application_object.ts'

const applicationObjectContent =
  'export class ApplicationObject extends DurableObject {}\n'

/** The names in `@pistonjs/objects` that a call from outside cannot reach. */
const reservedMethods: ReadonlySet<string> = new Set([
  'fetch',
  'connect',
  'alarm',
  'webSocketMessage',
  'webSocketClose',
  'webSocketError',
  'name',
  'id',
  'dup',
  'then',
  'constructor',
  'cached',
  'transaction',
  'laterIn',
  'broadcast',
  'connections',
  'ctx',
  'env',
])

export async function generateObjectFiles(
  root: string,
  input: string,
  arguments_: readonly string[],
  options: WriteOptions,
): Promise<void> {
  const name = generatorName(input, 'object')
  const methods = objectMethodNames(arguments_)
  const classes = findAppClasses(root)
  requireAvailable(name, classes)

  const object: GeneratedFile = {
    path: name.path,
    content: renderObject(name.className, methods),
  }

  const files: GeneratedFile[] = [
    ...(classes.has('ApplicationObject')
      ? []
      : [{ path: applicationObjectPath, content: applicationObjectContent }]),
    object,
    {
      path: `test/objects/${name.stem}_test.ts`,
      content: renderObjectTest(name.className, methods),
    },
  ]

  const plan = new FilePlan(root, options)
  await plan.collect(files)
  await plan.write()
}

function objectMethodNames(args: readonly string[]): string[] {
  const names = new Set<string>()

  return args.map((argument) => {
    if (!/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/i.test(argument)) {
      throw new Error(
        `${JSON.stringify(argument)}: Use a camelCase or snake_case method name.`,
      )
    }

    const stem = snakeCase(argument)
    const pascal = appNameOf(`app/${stem}.ts`)
    const method = pascal.charAt(0).toLowerCase() + pascal.slice(1)

    if (reservedMethods.has(method)) {
      throw new Error(
        `${argument}: Durable Objects use the name ${method} themselves. Choose another one.`,
      )
    }

    if (names.has(method)) {
      throw new Error(`${argument}: The method is already in use.`)
    }

    names.add(method)

    return method
  })
}

function renderObject(className: string, methods: readonly string[]): string {
  const start = `export class ${className} extends ApplicationObject`

  if (methods.length === 0) return `${start} {}\n`

  const body = methods.map((method) => `  async ${method}() {}`).join('\n\n')

  return `${start} {\n${body}\n}\n`
}

function renderObjectTest(
  className: string,
  methods: readonly string[],
): string {
  if (methods.length === 0) {
    return [
      "import { expect, test } from 'vitest'",
      '',
      `test('${className} runs in its Durable Object', async () => {`,
      `  const isInstance = await runInObject(`,
      `    ${className},`,
      `    (object) => object instanceof ${className},`,
      '  )',
      '',
      '  expect(isInstance).toBe(true)',
      '})',
      '',
    ].join('\n')
  }

  return [
    "import { expect, test } from 'vitest'",
    '',
    `test('${className} handles calls', async () => {`,
    `  const object = ${className}.get()`,
    '',
    ...methods.map(
      (method) => `  expect(await object.${method}()).toBeUndefined()`,
    ),
    '})',
    '',
  ].join('\n')
}
