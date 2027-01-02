import { parseEnv } from 'node:util'
import { findAppClasses, findFactories } from '../../autoload/app-classes.js'
import { readTarget } from '../../file-writes.js'
import { type ModelOptions, writeModelPlan } from '../model.js'
import { requireGeneratedNames } from '../names.js'
import { type RouteAddition, planRoutes } from '../routes-file.js'
import { FilePlan, type GeneratedFile } from '../writer.js'
import { planApplicationController } from './application-controller.js'
import { planAuthConfig } from './cloudflare-config.js'
import { authenticatedController } from './templates/authenticated-controller.js'
import { changePasswordForm } from './templates/change-password-form.js'
import { changePasswordPage } from './templates/change-password-page.js'
import { notSignedIn } from './templates/not-signed-in.js'
import { passwordsController } from './templates/passwords-controller.js'
import { passwordsTest } from './templates/passwords-test.js'
import { sessionFactory } from './templates/session-factory.js'
import { sessionTest } from './templates/session-test.js'
import { session } from './templates/session.js'
import { sessionsController } from './templates/sessions-controller.js'
import { sessionsTest } from './templates/sessions-test.js'
import { signInForm } from './templates/sign-in-form.js'
import { signInPage } from './templates/sign-in-page.js'
import { signInSupport } from './templates/sign-in-support.js'
import { signUpPage } from './templates/sign-up-page.js'
import { signUpsController } from './templates/sign-ups-controller.js'
import { signUpsTest } from './templates/sign-ups-test.js'
import { tooManyAttempts } from './templates/too-many-attempts.js'
import { userFactory } from './templates/user-factory.js'
import { userTest } from './templates/user-test.js'
import { user } from './templates/user.js'

interface AuthOptions extends ModelOptions {
  readonly 'sign-up'?: boolean | undefined
}

const models = [user, session]
const signUpFiles = [signUpsController, signUpPage, signUpsTest]

const baseFiles = [
  ...models,
  userFactory,
  sessionFactory,
  userTest,
  sessionTest,
  notSignedIn,
  tooManyAttempts,
  signInForm,
  changePasswordForm,
  authenticatedController,
  passwordsController,
  changePasswordPage,
  signInSupport,
  sessionsTest,
  passwordsTest,
]

interface ControllerRoutes {
  readonly file: GeneratedFile
  readonly controller: string
  readonly actions: readonly (readonly [
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    action: string,
  ])[]
}

const authRoutes = (sessions: GeneratedFile): readonly ControllerRoutes[] => [
  {
    file: sessions,
    controller: 'SessionsController',
    actions: [
      ['get', '/sign-in', 'new'],
      ['post', '/sign-in', 'create'],
      ['delete', '/sign-out', 'destroy'],
    ],
  },
  {
    file: passwordsController,
    controller: 'PasswordsController',
    actions: [
      ['get', '/password', 'edit'],
      ['patch', '/password', 'update'],
    ],
  },
  {
    file: signUpsController,
    controller: 'SignUpsController',
    actions: [
      ['get', '/sign-up', 'new'],
      ['post', '/sign-up', 'create'],
    ],
  },
]

export async function generateAuthFiles(
  root: string,
  options: AuthOptions,
): Promise<void> {
  const signUp = options['sign-up'] === true
  const classes = findAppClasses(root)
  const factories = findFactories(root, classes)

  const page = signInPage(signUp)
  const currentPage = await readTarget(root, page.path)

  // Adding sign-up later keeps the page that this generator wrote before.
  const needsSignUpLink =
    signUp &&
    !options.force &&
    currentPage?.includes('SignInForm') === true &&
    !currentPage.includes('/sign-up')

  const sessions = sessionsController(signUp && !needsSignUpLink)

  const files = [
    ...baseFiles,
    sessions,
    ...(needsSignUpLink ? [] : [page]),
    ...(signUp ? signUpFiles : []),
  ]

  requireGeneratedNames(
    files.map(({ path }) => path),
    new Map([...classes, ...factories]),
  )

  const plan = new FilePlan(root, options)
  await plan.collect(files)

  const additions = authRoutes(sessions)
    .filter(({ file }) => files.includes(file) && !plan.keeps(file))
    .flatMap(({ controller, actions }) =>
      actions.map(([method, path, action]): RouteAddition => ({
        method,
        path,
        controller,
        action,
      })),
    )

  const appController = await planApplicationController(root)
  const routes = await planRoutes(root, additions)
  const config = await planAuthConfig(root)

  const edits = [
    appController,
    routes?.file,
    'path' in config ? config : undefined,
  ].filter((file): file is GeneratedFile => file !== undefined)

  await plan.collect(edits)

  const vars = parseEnv((await readTarget(root, '.dev.vars')) ?? '')
  await writeModelPlan(plan, models, options)

  const notes = [
    ...(!appController
      ? [
          'Make ApplicationController extend AuthenticatedController in app/controllers/application_controller.ts.',
        ]
      : []),
    ...(routes?.warning ? [routes.warning] : []),
    ...('warning' in config ? [config.warning] : []),
    ...(plan.keeps(user)
      ? [
          'Your existing User model needs these members. Lowercase the emails that you already store.',
          '  email: string().required().unique().check(z.email().max(254).toLowerCase())',
          '  password: password().required()',
          "  sessions = hasMany(() => Session, { onDelete: 'delete' })",
        ]
      : []),
    ...(needsSignUpLink
      ? [
          `Add a link to the sign-up page in ${page.path}.`,
          `Pass it returnTo: this.returnTo from new() in ${sessions.path}.`,
          '  <a href={`/sign-up?${new URLSearchParams({ return_to: returnTo })}`}>Sign up</a>',
        ]
      : []),
    ...(options['no-migration'] && !options['dry-run']
      ? ['Run piston generate migration, then piston db migrate.']
      : []),
    'Controllers that extend ApplicationController require sign-in by default.',
    'Use signIn() in existing tests for pages that require sign-in.',
    'Add these lines to db/seeds.ts to create the first user and print its password.',
    "  if ((await User.where({ email: 'you@example.com' }).first()) === null) {",
    '    const password = crypto.randomUUID()',
    "    await User.create({ email: 'you@example.com', password })",
    '    console.log(`First sign-in password: ${password}`)',
    '  }',
    'Run piston db seed on your machine, or piston db seed production after a deploy.',
    'Use this form to add a sign-out button.',
    '  <form action="/sign-out" method="post">',
    '    <input type="hidden" name="_method" value="DELETE" />',
    '    <button type="submit">Sign out</button>',
    '  </form>',
    ...(!vars.SECRET_KEY?.trim()
      ? [
          'Add SECRET_KEY to .dev.vars. Generate its value with openssl rand -hex 32.',
        ]
      : []),
  ]

  process.stdout.write(notes.join('\n') + '\n')
}
