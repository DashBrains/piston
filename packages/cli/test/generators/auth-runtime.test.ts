import { execFile } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'
import { copyAuthFixture, writeAuthFixture } from '../support/auth-fixture.js'
import { runPiston } from '../support/models-fixture.js'

const exec = promisify(execFile)
const cli = path.resolve(import.meta.dirname, '../..')

test('auth and a later scaffold run in workerd, typecheck and build', async () => {
  const root = copyAuthFixture()

  async function run(...args: string[]): Promise<string> {
    const result = await runPiston(root, args, 45_000)
    expect(result).toMatchObject({ status: 0, stderr: '' })

    return result.stdout
  }

  async function check(tool: string, ...args: string[]): Promise<void> {
    try {
      await exec(
        process.execPath,
        [path.join(cli, 'node_modules', tool), ...args],
        {
          cwd: root,
          env: { ...process.env, NO_COLOR: '1', PWD: root },
          timeout: 40_000,
        },
      )
    } catch (cause) {
      if (cause instanceof Error && 'stdout' in cause) {
        throw new Error(cause.message + '\n' + String(cause.stdout), { cause })
      }

      throw cause
    }
  }

  try {
    mkdirSync(path.join(root, 'node_modules/@pistonjs'), { recursive: true })
    symlinkSync(cli, path.join(root, 'node_modules/@pistonjs/cli'), 'dir')

    await run('generate', 'auth', '--sign-up')
    await run('generate', 'scaffold', 'Note', 'body:string:required')

    writeAuthFixture(
      root,
      'app/controllers/home_controller.ts',
      `export class HomeController extends ApplicationController {
  static skipBefore: Before<HomeController> = [
    [AuthenticatedController.requireUser, { only: ['welcome'] }],
  ]

  index() {
    return { email: this.user.email }
  }

  async welcome() {
    const user = await this.findUser()
    return { email: user?.email ?? null }
  }
}
`,
    )

    const routesFile = 'config/routes.ts'
    const routes = readFileSync(path.join(root, routesFile), 'utf8')

    writeAuthFixture(
      root,
      routesFile,
      routes.replace(
        "r.root(HomeController, 'index')",
        "$&\n  r.get('/welcome', HomeController, 'welcome')",
      ),
    )

    writeAuthFixture(
      root,
      'test/auth_integration_test.ts',
      `import { expect, test } from 'vitest'
import { signIn } from './support/sign_in.js'

test('ordinary actions require sign-in and public actions can read the user', async () => {
  assertRedirect(await request.get('/'), '/sign-in?return_to=%2F', 302)

  const visitor = await request.json.get('/welcome')
  expect(await visitor.json()).toEqual({ email: null })

  const user = await UserFactory.create()
  const browser = await signIn(user)
  const home = await browser.json.get('/')
  expect(await home.json()).toEqual({ email: user.email })
  const welcome = await browser.json.get('/welcome')
  expect(await welcome.json()).toEqual({ email: user.email })
})
`,
    )

    writeAuthFixture(
      root,
      'vitest.config.ts',
      `import { pistonTest } from '@pistonjs/cli/vitest'

export default { plugins: [pistonTest()] }
`,
    )

    writeAuthFixture(
      root,
      'vite.config.ts',
      `import { piston } from '@pistonjs/cli/vite'

export default { plugins: [piston()] }
`,
    )

    writeAuthFixture(
      root,
      'test/tsconfig.json',
      JSON.stringify({
        extends: '../tsconfig.json',
        include: ['.', '.piston/names.ts', '../.piston/**/*'],
      }),
    )

    await run('db', 'migrate')
    const tested = await run('test', '--maxWorkers=3')
    expect(tested).toMatch(/Test Files\s+8 passed \(8\)/)

    await check('typescript/bin/tsc', '--noEmit', '-p', root)
    await check('typescript/bin/tsc', '--noEmit', '-p', path.join(root, 'test'))
    await check('vite/bin/vite.js', 'build')
  } finally {
    rmSync(root, { recursive: true })
  }
}, 120_000)
