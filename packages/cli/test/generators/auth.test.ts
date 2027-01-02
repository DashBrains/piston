import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { copyAuthFixture, writeAuthFixture } from '../support/auth-fixture.js'
import { runPiston } from '../support/models-fixture.js'

const config = 'cloudflare.config.ts'
const controller = 'app/controllers/application_controller.ts'
const user = 'app/models/user.ts'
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

test.each([false, true])(
  'writes sign-in with sign-up set to %s and is safe to rerun',
  async (signUp) => {
    const flags = signUp ? ['--sign-up'] : []
    const result = await auth(...flags)

    expect(result).toMatchObject({ status: 0, stderr: '' })

    expect(result.stdout).toContain(
      'Run piston db migrate to apply the new migration.',
    )

    expect(result.stdout).toContain('Add SECRET_KEY to .dev.vars.')
    expect(result.stdout).toContain('signIn()')
    expect(result.stdout).toContain('db/seeds.ts')
    expect(result.stdout).toContain('<form action="/sign-out" method="post">')

    const required = [
      user,
      'app/models/session.ts',
      'app/controllers/authenticated_controller.ts',
      'app/controllers/sessions_controller.ts',
      'app/controllers/passwords_controller.ts',
      'app/errors/not_signed_in.ts',
      'app/errors/too_many_attempts.ts',
      'app/forms/sign_in_form.ts',
      'app/forms/change_password_form.ts',
      'app/views/sign_in_page.tsx',
      'app/views/change_password_page.tsx',
      'test/support/sign_in.ts',
      'test/factories/user_factory.ts',
      'test/factories/session_factory.ts',
      'test/models/user_test.ts',
      'test/models/session_test.ts',
      'test/controllers/sessions_controller_test.ts',
      'test/controllers/passwords_controller_test.ts',
      'db/schema.json',
    ]

    for (const file of required) expect(read(file)).not.toBe('')

    expect(read(controller)).toBe(
      'export class ApplicationController extends AuthenticatedController {}\n',
    )

    expect(read(user)).toContain(
      "sessions = hasMany(() => Session, { onDelete: 'delete' })",
    )

    const routes = read('config/routes.ts')
    expect(routes).toContain("r.root(HomeController, 'index')")
    expect(routes).toContain("r.get('/sign-in', SessionsController, 'new')")
    expect(routes).toContain("r.post('/sign-in', SessionsController, 'create')")

    expect(routes).toContain(
      "r.delete('/sign-out', SessionsController, 'destroy')",
    )

    expect(routes).toContain("r.get('/password', PasswordsController, 'edit')")

    expect(routes).toContain(
      "r.patch('/password', PasswordsController, 'update')",
    )

    expect(routes.includes("r.get('/sign-up', SignUpsController, 'new')")).toBe(
      signUp,
    )

    expect(
      routes.includes("r.post('/sign-up', SignUpsController, 'create')"),
    ).toBe(signUp)

    const signInPage = read('app/views/sign_in_page.tsx')
    expect(signInPage.includes('/sign-up')).toBe(signUp)
    expect(signInPage.includes('returnTo')).toBe(signUp)

    const sessions = read('app/controllers/sessions_controller.ts')
    expect(sessions).toContain('this.redirect(this.returnTo)')
    expect(sessions).not.toContain('URL.parse')
    expect(sessions.includes('returnTo: this.returnTo')).toBe(signUp)

    expect(read('app/controllers/authenticated_controller.ts')).toContain(
      'protected get returnTo(): string',
    )

    if (signUp) {
      const signUps = read('app/controllers/sign_ups_controller.ts')
      expect(signUps).toContain('this.redirect(this.returnTo)')
      expect(signUps).toContain('returnTo: this.returnTo')
      expect(signUps).not.toContain('URL.parse')
      expect(read('app/views/sign_up_page.tsx')).toContain('returnTo')
    }

    for (const file of [
      'app/controllers/sign_ups_controller.ts',
      'app/views/sign_up_page.tsx',
      'test/controllers/sign_ups_controller_test.ts',
    ]) {
      expect(existsSync(path.join(root, file))).toBe(signUp)
    }

    const migrations = readdirSync(path.join(root, 'db/migrate'))
    expect(migrations).toHaveLength(1)
    const sql = read('db/migrate/' + migrations[0])
    expect(sql).toContain('CREATE TABLE `users`')
    expect(sql).toContain('CREATE TABLE `sessions`')
    expect(sql).toContain('FOREIGN KEY (`user_id`) REFERENCES `users`(`id`)')

    const settings = read(config)
    expect(settings).toContain("name: 'models-fixture'")
    expect(settings).toContain('SECRET_KEY: bindings.secret()')
    expect(settings).toMatch(/namespace: '[0-9]+'/)
    expect(settings).toContain('simple: { limit: 10, period: 60 }')

    const second = await auth(...flags)
    expect(second).toMatchObject({ status: 0, stderr: '' })

    expect(second.stdout).not.toMatch(
      /^\s*(?:create|update|route|overwrite)\s/m,
    )

    expect(read(config)).toBe(settings)
    expect(read('config/routes.ts')).toBe(routes)
    expect(readdirSync(path.join(root, 'db/migrate'))).toEqual(migrations)
  },
)

test('honors the normal conflict rules for an existing User', async () => {
  const existing = `export class User extends ApplicationModel.fields({
  email: string().required().unique(),
  password: password().required(),
  nickname: string(),
}) {}
`

  write(user, existing)

  const conflict = await auth()
  expect(conflict.status).toBe(1)
  expect(conflict.stderr).toContain('app/models/user.ts')
  expect(conflict.stderr).toContain('--force')
  expect(conflict.stderr).toContain('--skip')
  expect(existsSync(path.join(root, 'app/models/session.ts'))).toBe(false)

  const skipped = await auth('--skip')
  expect(skipped).toMatchObject({ status: 0, stderr: '' })
  expect(skipped.stdout).toContain('skip  app/models/user.ts')
  expect(skipped.stdout).toContain('Your existing User model')
  expect(read(user)).toBe(existing)
  expect(read('db/schema.json')).toContain('"nickname"')

  const forced = await auth('--force', '--no-migration')
  expect(forced).toMatchObject({ status: 0, stderr: '' })
  expect(forced.stdout).toContain('overwrite  app/models/user.ts')
  expect(read(user)).toContain('z.email().max(254).toLowerCase()')
})

test('adds sign-up later without touching an edited sign-in page', async () => {
  expect(await auth()).toMatchObject({ status: 0, stderr: '' })

  const page = 'app/views/sign_in_page.tsx'
  const edited = read(page).replace('<h1>Sign in</h1>', '<h1>Welcome</h1>')
  write(page, edited)

  const result = await auth('--sign-up')

  expect(result).toMatchObject({ status: 0, stderr: '' })
  expect(result.stdout).toContain(`Add a link to the sign-up page in ${page}.`)
  expect(result.stdout).toContain('returnTo: this.returnTo')
  expect(result.stdout).toContain('return_to')
  expect(read(page)).toBe(edited)

  expect(read('app/controllers/sessions_controller.ts')).not.toContain(
    'returnTo: this.returnTo',
  )

  expect(read('app/views/sign_up_page.tsx')).toContain('SignUpPage')
  expect(read('config/routes.ts')).toContain("r.get('/sign-up'")
})

test('a dry run stages both models without writing files', async () => {
  const before = readdirSync(root, { recursive: true }).sort()
  const result = await auth('--dry-run')

  expect(result).toMatchObject({ status: 0, stderr: '' })
  expect(result.stdout).toMatch(/create  db\/migrate\/\d+_create_\w+\.sql/)
  expect(result.stdout).not.toContain('Run piston db migrate to apply')
  expect(readdirSync(root, { recursive: true }).sort()).toEqual(before)
})

test('controller, resource and scaffold tests use a signed-in browser after auth', async () => {
  expect(await auth('--no-migration')).toMatchObject({ status: 0, stderr: '' })

  const commands = [
    ['controller', 'Dashboard', 'index', 'dashboard_controller_test.ts'],
    [
      'resource',
      'Article',
      'title:string:required',
      'articles_controller_test.ts',
    ],
    ['scaffold', 'Note', 'body:string:required', 'notes_controller_test.ts'],
  ] as const

  for (const [kind, name, fieldOrAction, file] of commands) {
    const flags = kind === 'controller' ? [] : ['--no-migration']

    const result = await runPiston(root, [
      'g',
      kind,
      name,
      fieldOrAction,
      ...flags,
    ])

    expect(result).toMatchObject({ status: 0, stderr: '' })

    const generated = read('test/controllers/' + file)
    expect(generated).toContain('let browser: TestClient')

    expect(generated).toContain(
      'browser = await signIn(await UserFactory.create())',
    )

    expect(generated).toMatch(/await browser\.(?:json\.)?get/)
    expect(generated).not.toContain('await request.')
  }
})

test('requires a database application and advertises its options', async () => {
  const help = await auth('--help')
  expect(help.status).toBe(0)

  expect(help.stdout).toContain(
    'piston generate auth [--sign-up] [--no-migration] [--force | --skip] [--dry-run]',
  )

  write(
    'package.json',
    JSON.stringify({
      name: 'core-only',
      dependencies: { '@pistonjs/core': 'workspace:*' },
    }),
  )

  const result = await auth()
  expect(result.status).toBe(1)

  expect(result.stderr).toContain(
    'package.json lists @pistonjs/database in dependencies',
  )
})
