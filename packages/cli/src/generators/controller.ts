import { existsSync } from 'node:fs'
import path from 'node:path'
import { Controller } from '@pistonjs/core'
import { resourceName, snakeCase } from '@pistonjs/core/names'
import {
  type AppClasses,
  appNameOf,
  findAppClasses,
  findFactories,
} from '../autoload/app-classes.js'
import {
  controllerTestClient,
  signInSupportPath,
} from './controller-test-client.js'
import { literal } from './field-values.js'
import {
  type GeneratorName,
  generatorName,
  requireGeneratedNames,
} from './names.js'
import { type RouteAddition, planRoutes } from './routes-file.js'
import { sentenceCase } from './template-layout.js'
import { FilePlan, type GeneratedFile, type WriteOptions } from './writer.js'

const resourceActions: ReadonlyMap<string, ActionRoute> = new Map([
  ['index', ['get', '']],
  ['new', ['get', '/new']],
  ['create', ['post', '']],
  ['show', ['get', '/1']],
  ['edit', ['get', '/1/edit']],
  ['update', ['patch', '/1']],
  ['destroy', ['delete', '/1']],
])

type ActionRoute = readonly [method: string, suffix: string]
interface Action {
  readonly name: string
  readonly route: ActionRoute
  readonly resource: boolean
  readonly view?:
    | (GeneratedFile & { readonly name: string; readonly title: string })
    | undefined
}

export async function generateControllerFiles(
  root: string,
  input: string,
  arguments_: readonly string[],
  options: WriteOptions,
): Promise<void> {
  const name = generatorName(input, 'controller')
  const resource = resourceName(name.className)
  const actions = controllerActions(resource, arguments_)
  const classes = findAppClasses(root)
  const factories = findFactories(root, classes)

  const views = actions.flatMap(({ view }) =>
    view === undefined ? [] : [view],
  )

  requireGeneratedNames(
    [name.path, ...views.map(({ path }) => path)],
    new Map([...classes, ...factories]),
  )

  const base = controllerBase(classes)
  const controller = controllerFile(name, base, actions.map(actionMethod))

  const signedIn =
    actions.length > 0 && existsSync(path.join(root, signInSupportPath))

  const files = [
    controller,
    {
      path: `test/controllers/${name.stem}_test.ts`,
      content: controllerTest(
        name.className,
        base,
        resource,
        actions,
        signedIn,
      ),
    },
    ...views,
  ]

  const plan = new FilePlan(root, options)
  await plan.collect(files)

  const route = plan.keeps(controller)
    ? undefined
    : await planRoutes(
        root,
        controllerRoutes(name.className, resource, actions),
      )

  if (route?.file !== undefined) await plan.collect([route.file])

  await plan.write()

  if (route?.warning !== undefined) process.stdout.write(`${route.warning}\n`)
}

export function controllerBase(classes: AppClasses): string {
  return classes.has('ApplicationController')
    ? 'ApplicationController'
    : 'Controller'
}

export function controllerFile(
  name: GeneratorName,
  base: string,
  methods: readonly string[],
): GeneratedFile {
  const start = `export class ${name.className} extends ${base}`

  const content =
    methods.length === 0
      ? `${start} {}\n`
      : `${start} {\n${methods.join('\n\n')}\n}\n`

  return { path: name.path, content }
}

function controllerActions(
  resource: string,
  args: readonly string[],
): Action[] {
  const names = new Set<string>()

  return args.map((argument) => {
    if (!/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/i.test(argument)) {
      throw new Error(
        `${JSON.stringify(argument)}: Use a camelCase or snake_case action name.`,
      )
    }

    const stem = snakeCase(argument)
    const pascal = appNameOf(`app/${stem}.ts`)
    const name = pascal.charAt(0).toLowerCase() + pascal.slice(1)

    if (name === 'c' || name in Controller.prototype) {
      throw new Error(`${argument}: The controller already uses this name.`)
    }

    if (names.has(name))
      throw new Error(`${argument}: The action is already in use.`)

    names.add(name)

    const route = resourceActions.get(name)

    const view =
      route === undefined || route[0] === 'get'
        ? actionView(resource, stem)
        : undefined

    return {
      name,
      route: route ?? ['get', `/${stem}`],
      resource: route !== undefined,
      view,
    }
  })
}

function actionView(
  resource: string,
  stem: string,
): NonNullable<Action['view']> {
  const path = `app/views/${resource}/${stem}.tsx`
  const name = appNameOf(path)
  const title = sentenceCase(`${resource} ${stem}`)

  return {
    path,
    name,
    title,
    content: `export function ${name}() {
  return (
    <>
      <title>${title}</title>
      <h1>${title}</h1>
    </>
  )
}
`,
  }
}

function actionMethod({ name, view }: Action): string {
  const body =
    view === undefined
      ? ['    return this.c.body(null, 204)']
      : [`    return this.render(${view.name})`]

  return [`  ${name}() {`, ...body, '  }'].join('\n')
}

function controllerRoutes(
  controller: string,
  resource: string,
  actions: readonly Action[],
): RouteAddition[] {
  // Static action paths must match before a resource's /:id path.
  const additions: RouteAddition[] = actions
    .filter((action) => !action.resource)
    .map(({ name: action, route: [, suffix] }) => ({
      method: 'get',
      path: `/${resource}${suffix}`,
      controller,
      action,
    }))

  if (actions.some((action) => action.resource)) {
    additions.push({ method: 'resources', controller })
  }

  return additions
}

function controllerTest(
  name: string,
  base: string,
  resource: string,
  actions: readonly Action[],
  signedIn: boolean,
): string {
  const { client, setup } = controllerTestClient(signedIn)

  const tests = actions.map(({ route: [method, suffix], view }) =>
    [
      `test('${method.toUpperCase()} ${suffix || '/'} answers', async () => {`,
      `  const response = await ${client}.${method}(${literal(`/${resource}${suffix}`)})`,
      '',
      `  expect(response.status).toBe(${view === undefined ? 204 : 200})`,
      ...(view === undefined
        ? []
        : [
            '',
            `  expect(await response.text()).toContain(${literal(`<h1>${view.title}</h1>`)})`,
          ]),
      '})',
    ].join('\n'),
  )

  if (tests.length === 0) {
    tests.push(
      [
        "test('the controller uses the application base', () => {",
        `  expect(${name}.prototype).toBeInstanceOf(${base})`,
        '})',
      ].join('\n'),
    )
  }

  return [setup, ...tests, ''].join('\n\n').trimEnd() + '\n'
}
