import { execFile } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'
import { copyAuthFixture, writeAuthFixture } from '../support/auth-fixture.js'
import { runPiston } from '../support/models-fixture.js'
import { writePolicyFixture } from '../support/policy-fixture.js'

const exec = promisify(execFile)
const cli = path.resolve(import.meta.dirname, '../..')

test('auth, a scaffold and policies run in workerd, typecheck and build', async () => {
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

    await run(
      'generate',
      'scaffold',
      'Note',
      'body:string:required',
      'author:references=User:required',
    )

    await run('generate', 'policy', 'Note')
    await run('generate', 'model', 'Draft')
    await run('generate', 'policy', 'Draft')
    writePolicyFixture(root)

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
        "$&\n  r.get('/welcome', HomeController, 'welcome')\n  r.get('/check-note/:id', NoteAccessController, 'show')\n  r.get('/editability/:id', NoteAccessController, 'editability')\n  r.get('/hidden-note', NoteAccessController, 'hidden')\n  r.get('/truthy-rule', NoteAccessController, 'truthy')",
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

test('sign-in and sign-up links keep return_to across pages and rejected forms', async () => {
  const existing = await UserFactory.create()
  const destination = '/password?tab=security'
  const query = new URLSearchParams({ return_to: destination })

  const signInPage = await request.get(\`/sign-in?\${query}\`)
  expect(await signInPage.text()).toContain(
    \`<a href="/sign-up?\${query}">Sign up</a>\`,
  )

  const failedSignIn = await request.post(\`/sign-in?\${query}\`, {
    email: existing.email,
    password: 'wrong',
  })

  expect(failedSignIn.status).toBe(422)
  expect(await failedSignIn.text()).toContain(
    \`<a href="/sign-up?\${query}">Sign up</a>\`,
  )

  const signUpPage = await request.get(\`/sign-up?\${query}\`)
  expect(await signUpPage.text()).toContain(
    \`<a href="/sign-in?\${query}">Sign in</a>\`,
  )

  const failedSignUp = await request.post(\`/sign-up?\${query}\`, {
    email: existing.email,
    password: 'sample password',
  })

  expect(failedSignUp.status).toBe(422)
  expect(await failedSignUp.text()).toContain(
    \`<a href="/sign-in?\${query}">Sign in</a>\`,
  )

  const signedUp = await request.post(\`/sign-up?\${query}\`, {
    email: 'grace@example.com',
    password: 'sample password',
  })

  assertRedirect(signedUp, destination, 303)
})

test.each([
  '//evil.example',
  '/\\\\evil.example',
  'https://evil.example',
  'javascript:alert(1)',
  'https://app.test@evil.example',
  'https://app.test//evil.example',
])('sign-in and sign-up drop unsafe return_to "%s"', async (unsafe) => {
  const user = await UserFactory.create()
  const query = new URLSearchParams({ return_to: unsafe })

  const signInPage = await request.get(\`/sign-in?\${query}\`)
  expect(await signInPage.text()).toContain('href="/sign-up?return_to=%2F"')

  const signUpPage = await request.get(\`/sign-up?\${query}\`)
  expect(await signUpPage.text()).toContain('href="/sign-in?return_to=%2F"')

  const signedIn = await request.post(\`/sign-in?\${query}\`, {
    email: user.email,
    password: 'sample password',
  })

  assertRedirect(signedIn, '/', 303)

  const signedUp = await request.post(\`/sign-up?\${query}\`, {
    email: \`new-\${crypto.randomUUID()}@example.com\`,
    password: 'sample password',
  })

  assertRedirect(signedUp, '/', 303)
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
    const tested = await run('test', '--maxWorkers=2', '--reporter=verbose')
    expect(tested).toContain('test/policies/note_policy_test.ts')
    expect(tested).toContain('test/policies/draft_policy_test.ts')
    expect(tested).toMatch(/Test Files\s+12 passed \(12\)/)

    await check('typescript/bin/tsc', '--noEmit', '-p', root)
    await check('typescript/bin/tsc', '--noEmit', '-p', path.join(root, 'test'))
    await check('vite/bin/vite.js', 'build')
  } finally {
    rmSync(root, { recursive: true })
  }
}, 120_000)
