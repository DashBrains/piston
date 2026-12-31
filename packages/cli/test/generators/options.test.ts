import { readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { copyModelsFixture, runPiston } from '../support/models-fixture.js'

let root = ''

beforeEach(() => {
  root = copyModelsFixture()
})

afterEach(() => {
  rmSync(root, { recursive: true })
})

function run(...args: string[]) {
  return runPiston(root, args)
}

function read(file: string): string {
  return readFileSync(path.join(root, file), 'utf8')
}

test('keeps plural error and form names and checks the generated class name', async () => {
  for (const error of ['TooManyRequests', 'InvalidCredentials']) {
    const result = await run('g', 'error', error)
    expect(result).toMatchObject({ status: 0, stderr: '' })

    expect(result.stdout).toContain(
      `${error === 'TooManyRequests' ? 'too_many_requests' : 'invalid_credentials'}.ts`,
    )
  }

  for (const [name, file, declaration] of [
    ['AccountSettings', 'account_settings_form', 'AccountSettingsForm'],
    ['LoginForms', 'login_form', 'LoginForm'],
    ['Request', 'request_form', 'RequestForm'],
  ] as const) {
    expect(await run('g', 'form', name)).toMatchObject({
      status: 0,
      stderr: '',
    })

    expect(read(`app/forms/${file}.ts`)).toContain(
      `export class ${declaration} extends ApplicationForm`,
    )
  }
})

test.each(['model', 'migration', 'routes'])(
  'reports the unknown option before usage for %s',
  async (kind) => {
    const args = kind === 'routes' ? ['routes'] : ['g', kind]
    const result = await run(...args, '--typo')

    expect(result.status).toBe(2)
    expect(result.stderr).toMatch(/^Unknown option '--typo'[^\n]*\nUsage:/)
  },
)

test.each([
  ['model', 'Lens', 'Len', 'lens', 'lenses', undefined],
  ['resource', 'Canvas', 'Canva', 'canvas', 'canvases', 'CanvasesController'],
  ['scaffold', 'Gas', 'Ga', 'gas', 'gases', 'GasesController'],
])(
  'keeps the requested model name with --force-plural for %s',
  async (kind, name, singular, stem, table, controller) => {
    const args = ['g', kind, name, 'title:string']
    const preview = await run(...args, '--dry-run', '--no-migration')
    expect(preview.status).toBe(0)

    expect(preview.stdout.split('\n')[0]).toBe(
      `Using ${singular} as the model name. Use --force-plural to keep ${name}.`,
    )

    const result = await run(...args, '--force-plural')
    expect(result).toMatchObject({ status: 0, stderr: '' })
    expect(result.stdout).not.toContain('--force-plural')

    expect(read(`app/models/${stem}.ts`)).toContain(
      `export class ${name} extends ApplicationModel`,
    )

    expect(read(`test/factories/${stem}_factory.ts`)).toContain(
      `export const ${name}Factory = factory(${name}`,
    )

    expect(read(`test/models/${stem}_test.ts`)).toContain(
      `await ${name}Factory.create`,
    )

    expect(read('db/schema.json')).toContain(`"${table}"`)

    const child = `kept:references=${name}:required`

    expect(await run('g', 'model', 'Child', child)).toMatchObject({
      status: 0,
      stderr: '',
    })

    if (controller === undefined) return

    expect(read('config/routes.ts')).toContain(`r.resources(${controller})`)

    expect(read(`app/controllers/${table}_controller.ts`)).toContain(
      `class ${controller} extends`,
    )

    expect(read(`test/controllers/${table}_controller_test.ts`)).toContain(
      `const collection = '/${table}'`,
    )
  },
)

test('stages a new model in the same file order as the written model', async () => {
  expect((await run('g', 'model', 'Article')).status).toBe(0)
  const schema = read('db/schema.json')

  expect(schema.indexOf('"articles"')).toBeGreaterThan(-1)
  expect(schema.indexOf('"articles"')).toBeLessThan(schema.indexOf('"posts"'))
})
