import { existsSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { copyAuthFixture, writeAuthFixture } from '../support/auth-fixture.js'
import { runPiston } from '../support/models-fixture.js'

const config = 'cloudflare.config.ts'
const controller = 'app/controllers/application_controller.ts'
let root = ''

beforeEach(() => {
  root = copyAuthFixture()
})

afterEach(() => {
  rmSync(root, { recursive: true })
})

function write(file: string, contents: string): void {
  writeAuthFixture(root, file, contents)
}

function read(file: string): string {
  return readFileSync(path.join(root, file), 'utf8')
}

function auth(...args: string[]) {
  return runPiston(root, ['g', 'auth', ...args])
}

test('adds a missing limiter without running the existing config or changing its secret declaration', async () => {
  write(
    config,
    `import { bindings as b, defineConfig, defineWorker } from '@pistonjs/cli/config'

throw new Error('The generator must read this file as text.')

export default defineConfig(({ mode }) => ({
  worker: defineWorker({
    name: 'custom-worker',
    env: {
      SECRET_KEY: b.secret(),
      MODE: b.text(mode),
    },
  }),
}))
`,
  )

  write('.dev.vars', 'export SECRET_KEY="a sample local secret"\n')

  const existing =
    'export class ApplicationController /* shared */ extends Controller {\n  hello() { return "world" }\n}\n'

  write(controller, existing)

  const result = await auth()

  expect(result).toMatchObject({ status: 0, stderr: '' })
  expect(result.stdout).not.toContain('Add SECRET_KEY to .dev.vars.')
  expect(result.stdout).not.toContain('a sample local secret')
  const settings = read(config)
  expect(settings).toContain("name: 'custom-worker'")
  expect(settings).toContain('MODE: b.text(mode)')
  expect(settings.match(/SECRET_KEY:/g)).toHaveLength(1)
  expect(settings).toContain('SIGN_IN_LIMIT: b.rateLimit(')

  expect(read(controller)).toBe(
    existing.replace('extends Controller', 'extends AuthenticatedController'),
  )
})

test('preserves an existing limiter and adds a missing secret', async () => {
  write(
    config,
    `import { bindings, defineWorker } from '@pistonjs/cli/config'

export default {
  worker: defineWorker({
    name: 'custom-worker',
    env: {
      SIGN_IN_LIMIT: bindings.rateLimit({ namespace: '456', simple: { limit: 10, period: 60 } }),
    },
  }),
}
`,
  )

  expect(await auth('--no-migration')).toMatchObject({ status: 0, stderr: '' })
  const settings = read(config)
  expect(settings.match(/SIGN_IN_LIMIT:/g)).toHaveLength(1)
  expect(settings).toContain("namespace: '456'")
  expect(settings).toContain('SECRET_KEY: bindings.secret()')
  expect(existsSync(path.join(root, 'db/migrate'))).toBe(false)
})

test('adds env and the bindings import to a Worker that has neither', async () => {
  write(
    config,
    `import { defineWorker } from '@pistonjs/cli/config'

// The settings of the site.
export default { worker: defineWorker({ name: 'my-worker' }) }
`,
  )

  expect(await auth('--no-migration')).toMatchObject({ status: 0, stderr: '' })

  const settings = read(config)

  expect(settings).toContain(
    "import { defineWorker, bindings } from '@pistonjs/cli/config'",
  )

  expect(settings).toContain('// The settings of the site.\nexport default')
  expect(settings).toContain("name: 'my-worker'")
  expect(settings).toContain('env: {')
  expect(settings).toContain('SECRET_KEY: bindings.secret()')
  expect(settings).toContain('SIGN_IN_LIMIT: bindings.rateLimit(')
})

test('leaves unusual config and controller shapes intact and prints manual edits', async () => {
  const settings = "export { config as default } from './settings.js'\n"

  const currentController =
    'export const ApplicationController = withTracing(Controller)\n'

  write(config, settings)
  write(controller, currentController)

  const result = await auth('--no-migration')

  expect(result).toMatchObject({ status: 0, stderr: '' })
  expect(read(config)).toBe(settings)
  expect(read(controller)).toBe(currentController)

  expect(result.stdout).toContain(
    'Make ApplicationController extend AuthenticatedController',
  )

  expect(result.stdout).toContain(
    "Add the missing auth bindings to the worker's env in cloudflare.config.ts.",
  )

  expect(result.stdout).toContain('SECRET_KEY: bindings.secret()')

  expect(result.stdout).toMatch(
    /SIGN_IN_LIMIT: bindings.rateLimit\(\{ namespace: '\d+'/,
  )

  expect(result.stdout).toContain(
    'Run piston generate migration, then piston db migrate.',
  )
})

test('leaves a parenthesized env and an imported Controller intact', async () => {
  const settings = `import { bindings, defineWorker } from '@pistonjs/cli/config'

export default {
  worker: defineWorker({ name: 'site', env: ({ MODE: bindings.text('a') }) }),
}
`

  const currentController = `import { Controller } from '../../lib/controller.js'

export class ApplicationController extends Controller {}
`

  write(config, settings)
  write(controller, currentController)

  const result = await auth('--no-migration')

  expect(result).toMatchObject({ status: 0, stderr: '' })
  expect(read(config)).toBe(settings)
  expect(read(controller)).toBe(currentController)
  expect(result.stdout).toContain('Add the missing auth bindings')
  expect(result.stdout).toContain('Make ApplicationController extend')
})

test('names a new Worker after the package', async () => {
  const manifest = JSON.parse(read('package.json')) as object
  write('package.json', JSON.stringify({ ...manifest, name: '@Acme/My_Shop' }))

  expect(await auth('--no-migration')).toMatchObject({ status: 0, stderr: '' })
  expect(read(config)).toContain("name: 'acme-my-shop'")
})
