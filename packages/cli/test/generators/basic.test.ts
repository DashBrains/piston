import { execFile } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { copyModelsFixture, runPiston } from '../support/models-fixture.js'

const exec = promisify(execFile)
const cli = path.resolve(import.meta.dirname, '../..')
const model = 'app/models/blog_post.ts'
const modelTest = 'test/models/blog_post_test.ts'
const factory = 'test/factories/blog_post_factory.ts'
let root = ''

beforeEach(() => {
  root = copyModelsFixture()
})

afterEach(() => {
  rmSync(root, { recursive: true })
})

function write(file: string, contents: string): void {
  const fullPath = path.join(root, file)
  mkdirSync(path.dirname(fullPath), { recursive: true })
  writeFileSync(fullPath, contents)
}

function read(file: string): string {
  return readFileSync(path.join(root, file), 'utf8')
}

function has(file: string): boolean {
  return existsSync(path.join(root, file))
}

function run(...args: string[]) {
  return runPiston(root, args)
}

async function expectFormat(...files: string[]): Promise<void> {
  const prettier = path.join(
    cli,
    '../../node_modules/prettier/bin/prettier.cjs',
  )

  const result = await exec(process.execPath, [prettier, '--check', ...files], {
    cwd: root,
  })

  expect(result.stderr).toBe('')
}

test('a dry run plans the model and migration without changing the fixture', async () => {
  const before = readdirSync(root, { recursive: true }).sort()

  const result = await run(
    'g',
    'model',
    'blog_posts',
    'title:string:required',
    '--dry-run',
  )

  expect(result).toMatchObject({ status: 0, stderr: '' })
  expect(result.stdout).toContain(`create  ${model}`)

  expect(result.stdout).toMatch(
    /create  db\/migrate\/\d{14}_create_blog_posts_and_posts\.sql/,
  )

  expect(result.stdout).not.toContain('Run piston db migrate')

  for (const file of [model, modelTest, factory, '.piston', 'db']) {
    expect(has(file)).toBe(false)
  }

  expect(readdirSync(root, { recursive: true }).sort()).toEqual(before)
})

test('uses the existing parent and emits the association and foreign key', async () => {
  write(
    'test/factories/post_factory.ts',
    'export const PostFactory = factory(Post, ({ index }) => ({\n  title: `Post ${index}`,\n}))\n',
  )

  const result = await run(
    'g',
    'model',
    'Article',
    'parent:references=Post:required',
  )

  expect(result).toMatchObject({ status: 0, stderr: '' })

  expect(read('app/models/article.ts')).toContain(
    'parent: belongsTo(() => Post).required()',
  )

  expect(read('test/factories/article_factory.ts')).toContain(
    'parentId: values.parentId ?? (await PostFactory.create()).id,',
  )

  expect(read('test/models/article_test.ts')).not.toContain('test.todo')

  const [migration] = readdirSync(path.join(root, 'db/migrate'))

  expect(read(`db/migrate/${migration}`)).toContain(
    'FOREIGN KEY (`parent_id`) REFERENCES `posts`(`id`)',
  )

  await expectFormat(
    'app/models/article.ts',
    'test/models/article_test.ts',
    'test/factories/article_factory.ts',
  )
})

test('rejects a required reference when the parent has no factory', async () => {
  const result = await run(
    'g',
    'model',
    'Article',
    'parent:references=Post:required',
    '--no-migration',
  )

  expect(result).toMatchObject({ status: 1, stdout: '' })

  expect(result.stderr).toContain(
    '"parent:references=Post:required": Define PostFactory in test/factories/post_factory.ts first.',
  )

  expect(has('app/models/article.ts')).toBe(false)
  expect(has('test/factories/article_factory.ts')).toBe(false)
  expect(has('test/models/article_test.ts')).toBe(false)
  expect(has('db')).toBe(false)
})

test('leaves an optional reference out of the factory without requiring a parent factory', async () => {
  const result = await run(
    'g',
    'model',
    'Article',
    'parent:references=Post',
    '--no-migration',
  )

  expect(result).toMatchObject({ status: 0, stderr: '' })

  expect(read('test/factories/article_factory.ts')).toBe(
    'export const ArticleFactory = factory(Article, () => ({}))\n',
  )

  expect(read('test/models/article_test.ts')).toContain('parentId: null,')

  await expectFormat(
    'app/models/article.ts',
    'test/models/article_test.ts',
    'test/factories/article_factory.ts',
  )
})

test('rejects a missing parent even with --no-migration', async () => {
  const result = await run(
    'g',
    'model',
    'Article',
    'author:references=User',
    '--no-migration',
  )

  expect(result).toMatchObject({ status: 1, stdout: '' })

  expect(result.stderr).toContain(
    '"author:references=User": Define the parent model User',
  )

  expect(has('app/models/article.ts')).toBe(false)
  expect(has('db')).toBe(false)
})

test('normalizes names and keeps identical files with --no-migration', async () => {
  for (const name of ['BlogPost', 'blog_post', 'blog_posts']) {
    const result = await run('g', 'model', name, 'title', '--no-migration')
    expect(result).toMatchObject({ status: 0, stderr: '' })

    expect(result.stdout).toContain(
      `${name === 'BlogPost' ? 'create' : 'identical'}  ${model}`,
    )
  }

  expect(has('db')).toBe(false)
})

test('reports every collision before writing and supports skip and force', async () => {
  write(model, 'export class BlogPost extends ApplicationModel.fields({}) {}\n')
  write(modelTest, '// Existing test\n')

  const rejected = await run('g', 'model', 'BlogPost', 'title:string')
  expect(rejected).toMatchObject({ status: 1, stdout: '' })
  expect(rejected.stderr).toContain(`${model}, ${modelTest}`)
  for (const file of ['db', '.piston', factory]) expect(has(file)).toBe(false)

  const kept = await run('g', 'model', 'BlogPost', 'title:string', '-s')
  expect(kept).toMatchObject({ status: 0, stderr: '' })
  expect(kept.stdout).toContain(`skip  ${model}`)
  expect(read(modelTest)).toBe('// Existing test\n')
  expect(has('db')).toBe(false)

  const replaced = await run('g', 'model', 'BlogPost', 'title:string', '-f')
  expect(replaced).toMatchObject({ status: 0, stderr: '' })
  expect(replaced.stdout).toContain(`overwrite  ${model}`)
  expect(read(model)).toContain('title: string()')
  expect(has('db/schema.json')).toBe(true)
})

test('rejects a symbolic link before writing files', async () => {
  write('target.ts', 'Keep this.\n')
  symlinkSync(path.join(root, 'target.ts'), path.join(root, model))

  const result = await run('g', 'model', 'blog_post', 'title', '--force')

  expect(result).toMatchObject({ status: 1, stdout: '' })
  expect(result.stderr).toContain('symbolic link')
  expect(read('target.ts')).toBe('Keep this.\n')
  expect(has(factory)).toBe(false)
})

test.each(['Controller', 'Request', 'ReadonlyArray', '../other'])(
  'rejects the name %s',
  async (name) => {
    const result = await run('g', 'model', name)
    expect(result).toMatchObject({ status: 1, stdout: '' })
    expect(result.stderr).toContain(name)
    expect(has('.piston')).toBe(false)
    expect(has('db')).toBe(false)
  },
)

test('the form and error generators work in an application without a database', async () => {
  write('package.json', '{"type":"module"}')

  expect(
    await run(
      'g',
      'form',
      'LoginForm',
      'email:string:required',
      'password:string:required:min=8',
      'remember:boolean:default=false',
      'hint:text',
    ),
  ).toMatchObject({ status: 0, stderr: '' })

  expect(read('app/forms/login_form.ts')).toContain(
    [
      'export class LoginForm extends ApplicationForm.fields({',
      '  email: z.string().min(1),',
      '  password: z.string().min(8),',
      '  remember: z.boolean().default(false),',
      '  hint: z.string().optional(),',
    ].join('\n'),
  )

  expect(
    await run('g', 'error', 'PlanLimitReached', '--status', '402'),
  ).toMatchObject({ status: 0, stderr: '' })

  expect(read('app/errors/plan_limit_reached.ts')).toBe(
    'export class PlanLimitReached extends ApplicationError {\n  static status = 402\n}\n',
  )

  expect(read('test/errors/plan_limit_reached_test.ts')).toContain(
    'expect(PlanLimitReached.status).toBe(402)',
  )

  expect(
    await run('g', 'error', 'UnknownProblem', '--status', '200'),
  ).toMatchObject({ status: 1 })

  expect(has('app/errors/unknown_problem.ts')).toBe(false)

  await expectFormat(
    'app/forms/login_form.ts',
    'test/forms/login_form_test.ts',
    'app/errors/plan_limit_reached.ts',
    'test/errors/plan_limit_reached_test.ts',
  )
})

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

test('formats long class headers, reference chains, error tests and route calls', async () => {
  const model = 'ExtremelyLongPublishingRecommendationMethod'
  const parent = 'SubscriptionPublishingRecommendation'

  const error =
    'ExtremelyLongApplicationSpecificBadPaymentCredentialsThatWillNotFit'

  expect(await run('g', 'model', parent, '--no-migration')).toMatchObject({
    status: 0,
    stderr: '',
  })

  expect(
    await run(
      'g',
      'model',
      model,
      `veryLongRecommendation:references=${parent}:required`,
      `reallyLongAssociatedRecommendation:references=${parent}:required:unique`,
      '--no-migration',
    ),
  ).toMatchObject({ status: 0, stderr: '' })

  expect(await run('g', 'error', error)).toMatchObject({
    status: 0,
    stderr: '',
  })

  expect(
    await run(
      'g',
      'controller',
      'BillingAccountingStatus',
      'monthlyAccountReport',
    ),
  ).toMatchObject({ status: 0, stderr: '' })

  await expectFormat(
    'app/models/extremely_long_publishing_recommendation_method.ts',
    'test/errors/extremely_long_application_specific_bad_payment_credentials_that_will_not_fit_test.ts',
    'config/routes.ts',
  )
})

test('wraps long class names and default values with the project formatter', async () => {
  const defaultTitle = `title:string:default=${'Draft title '.repeat(8).trim()}`

  expect(
    await run(
      'g',
      'model',
      'PublishingRecommendation',
      defaultTitle,
      '--no-migration',
    ),
  ).toMatchObject({ status: 0, stderr: '' })

  expect(
    await run(
      'g',
      'model',
      'RecommendationReview',
      'publishing_recommendation:references:required',
      'very_long_required_summary_headline_for_testing_wrapping:string:required',
      '--no-migration',
    ),
  ).toMatchObject({ status: 0, stderr: '' })

  expect(
    await run('g', 'form', 'PublishingRecommendation', defaultTitle),
  ).toMatchObject({ status: 0, stderr: '' })

  await expectFormat(
    'app/models/publishing_recommendation.ts',
    'test/models/publishing_recommendation_test.ts',
    'test/factories/publishing_recommendation_factory.ts',
    'app/models/recommendation_review.ts',
    'test/models/recommendation_review_test.ts',
    'test/factories/recommendation_review_factory.ts',
    'app/forms/publishing_recommendation_form.ts',
    'test/forms/publishing_recommendation_form_test.ts',
  )
})
