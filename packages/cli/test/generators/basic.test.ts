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
import { generateObjectFiles } from '../../src/generators/index.js'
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
  write(
    'package.json',
    '{ "type": "module", "dependencies": { "@pistonjs/core": "workspace:*" } }',
  )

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

test('the job generator requires @pistonjs/jobs and writes jobs with ApplicationJob when missing', async () => {
  const missingPackage = await run('g', 'job', 'FetchFeed', 'feedId:integer')
  expect(missingPackage).toMatchObject({ status: 1, stdout: '' })
  expect(missingPackage.stderr).toContain('@pistonjs/jobs')
  expect(has('app/jobs')).toBe(false)

  expect((await run('--help')).stdout).toContain('piston generate job')

  write(
    'package.json',
    '{ "type": "module", "dependencies": { "@pistonjs/core": "workspace:*", "@pistonjs/jobs": "workspace:*" } }',
  )

  const preview = await run(
    'g',
    'job',
    'FetchFeed',
    'feedId:integer',
    'url:string:max=500',
    'runAt:datetime:default=2026-01-01T12:30:00Z',
    '--dry-run',
  )

  expect(preview).toMatchObject({ status: 0, stderr: '' })
  expect(preview.stdout).toContain('create  app/jobs/application_job.ts')
  expect(preview.stdout).toContain('create  app/jobs/fetch_feed_job.ts')
  expect(preview.stdout).toContain('create  test/jobs/fetch_feed_job_test.ts')
  expect(has('app/jobs')).toBe(false)

  const created = await run(
    'g',
    'job',
    'FetchFeed',
    'feedId:integer',
    'url:string:max=500',
    'runAt:datetime:default=2026-01-01T12:30:00Z',
  )

  expect(created).toMatchObject({ status: 0, stderr: '' })

  expect(read('app/jobs/application_job.ts')).toBe(
    'export class ApplicationJob extends Job {}\n',
  )

  expect(read('app/jobs/fetch_feed_job.ts')).toBe(
    [
      "import * as z from 'zod'",
      '',
      'export class FetchFeedJob extends ApplicationJob.args({',
      '  feedId: z.int().optional(),',
      '  url: z.string().max(500).optional(),',
      "  runAt: z.iso.datetime().default('2026-01-01T12:30:00.000Z'),",
      '}) {',
      '  perform() {}',
      '}',
      '',
    ].join('\n'),
  )

  expect(read('test/jobs/fetch_feed_job_test.ts')).toContain(
    "runAt: '2026-01-01T12:30:00.000Z',",
  )

  expect(read('test/jobs/fetch_feed_job_test.ts')).toContain(
    'await FetchFeedJob.later(args)',
  )

  expect(read('test/jobs/fetch_feed_job_test.ts')).toContain(
    'assertEnqueued(FetchFeedJob, args)',
  )

  expect(read('test/jobs/fetch_feed_job_test.ts')).toContain('await runJobs()')

  // Customizing ApplicationJob stays untouched when generating another job.
  write(
    'app/jobs/application_job.ts',
    'export class ApplicationJob extends Job {\n  static override retries = 8\n}\n',
  )

  const cleanup = await run('g', 'job', 'CleanupJob', '--force')
  expect(cleanup).toMatchObject({ status: 0, stderr: '' })
  expect(cleanup.stdout).not.toContain('application_job.ts')

  expect(read('app/jobs/application_job.ts')).toContain('retries = 8')

  expect(read('app/jobs/cleanup_job.ts')).toBe(
    'export class CleanupJob extends ApplicationJob {\n  perform() {}\n}\n',
  )

  expect(read('test/jobs/cleanup_job_test.ts')).toContain(
    'await CleanupJob.later()',
  )

  expect(await run('g', 'job', 'Application')).toMatchObject({
    status: 1,
    stderr: expect.stringContaining('ApplicationJob'),
  })

  expect(await run('g', 'job', 'SyncFeed', 'feed:references')).toMatchObject({
    status: 1,
    stderr: expect.stringContaining('feedId:integer'),
  })

  await expectFormat(
    'app/jobs/application_job.ts',
    'app/jobs/fetch_feed_job.ts',
    'test/jobs/fetch_feed_job_test.ts',
    'app/jobs/cleanup_job.ts',
    'test/jobs/cleanup_job_test.ts',
  )
})

test('the failed-jobs generator requires @pistonjs/jobs and behaves like other generators', async () => {
  const missingJobs = await run('g', 'failed-jobs')
  expect(missingJobs).toMatchObject({ status: 1, stdout: '' })
  expect(missingJobs.stderr).toContain('@pistonjs/jobs')
  expect(has('app/models/failed_job.ts')).toBe(false)

  const help = (await run('--help')).stdout
  expect(help).toContain('piston generate failed-jobs')
  expect(help).toContain('piston jobs failed')
  expect(help).toContain('piston jobs retry')

  write(
    'package.json',
    '{ "type": "module", "dependencies": { "@pistonjs/core": "workspace:*", "@pistonjs/database": "workspace:*", "@pistonjs/jobs": "workspace:*" } }',
  )

  const preview = await run('g', 'failed-jobs', '--dry-run')
  expect(preview).toMatchObject({ status: 0, stderr: '' })
  expect(preview.stdout).toContain('create  app/models/failed_job.ts')
  expect(preview.stdout).toContain('create  test/models/failed_job_test.ts')

  expect(preview.stdout).toContain(
    'create  test/factories/failed_job_factory.ts',
  )

  expect(preview.stdout).toMatch(/create  db\/migrate\/\d{14}_.*\.sql/)
  expect(has('app/models/failed_job.ts')).toBe(false)
  expect(has('db')).toBe(false)

  const created = await run('g', 'failed-jobs')
  expect(created).toMatchObject({ status: 0, stderr: '' })
  expect(created.stdout).toContain('Run piston db migrate')

  expect(read('app/models/failed_job.ts')).toContain(
    'static async record(failure: JobFailure)',
  )

  expect(read('app/models/failed_job.ts')).toContain('async retry()')

  const migrations = readdirSync(path.join(root, 'db/migrate'))
  expect(migrations).toHaveLength(1)

  expect(read(`db/migrate/${migrations[0]}`)).toContain(
    'CREATE TABLE `failed_jobs`',
  )

  const second = await run('g', 'failed-jobs')
  expect(second).toMatchObject({ status: 0, stderr: '' })
  expect(second.stdout).toContain('identical  app/models/failed_job.ts')
  expect(readdirSync(path.join(root, 'db/migrate'))).toEqual(migrations)

  write('app/models/failed_job.ts', '// Custom failed job\n')

  const conflict = await run('g', 'failed-jobs')
  expect(conflict).toMatchObject({ status: 1, stdout: '' })
  expect(conflict.stderr).toContain('app/models/failed_job.ts')

  const skipped = await run('g', 'failed-jobs', '--skip')
  expect(skipped).toMatchObject({ status: 0, stderr: '' })
  expect(skipped.stdout).toContain('skip  app/models/failed_job.ts')
  expect(read('app/models/failed_job.ts')).toBe('// Custom failed job\n')

  const forced = await run('g', 'failed-jobs', '--force', '--no-migration')
  expect(forced).toMatchObject({ status: 0, stderr: '' })
  expect(forced.stdout).toContain('overwrite  app/models/failed_job.ts')
  expect(read('app/models/failed_job.ts')).toContain('class FailedJob')

  await expectFormat(
    'app/models/failed_job.ts',
    'test/models/failed_job_test.ts',
    'test/factories/failed_job_factory.ts',
  )
})

test('the object generator refuses method names that a Durable Object uses itself', async () => {
  for (const method of [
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
    'laterIn',
    'broadcast',
    'connections',
    'ctx',
    'env',
  ]) {
    await expect(
      generateObjectFiles(root, 'BadMethods', [method], {}),
      method,
    ).rejects.toThrow(`Durable Objects use the name ${method} themselves`)
  }

  await expect(
    generateObjectFiles(root, 'BadMethods', ['today', 'today'], {}),
  ).rejects.toThrow('already in use')

  expect(has('app/objects')).toBe(false)
})

test('the object generator requires @pistonjs/objects and writes methods and tests', async () => {
  const missingPackage = await run('g', 'object', 'LiveScores', 'today')
  expect(missingPackage).toMatchObject({ status: 1, stdout: '' })
  expect(missingPackage.stderr).toContain('@pistonjs/objects')
  expect(has('app/objects')).toBe(false)

  expect((await run('--help')).stdout).toContain('piston generate object')

  write(
    'package.json',
    '{ "type": "module", "dependencies": { "@pistonjs/core": "workspace:*", "@pistonjs/database": "workspace:*", "@pistonjs/objects": "workspace:*" } }',
  )

  const preview = await run(
    'g',
    'object',
    'LiveScores',
    'today',
    'refresh',
    '--dry-run',
  )

  expect(preview).toMatchObject({ status: 0, stderr: '' })
  expect(preview.stdout).toContain('create  app/objects/application_object.ts')
  expect(preview.stdout).toContain('create  app/objects/live_scores.ts')
  expect(preview.stdout).toContain('create  test/objects/live_scores_test.ts')
  expect(has('app/objects')).toBe(false)

  const created = await run('g', 'object', 'LiveScores', 'today', 'refresh')
  expect(created).toMatchObject({ status: 0, stderr: '' })

  expect(read('app/objects/application_object.ts')).toBe(
    'export class ApplicationObject extends DurableObject {}\n',
  )

  expect(read('app/objects/live_scores.ts')).toBe(
    [
      'export class LiveScores extends ApplicationObject {',
      '  async today() {}',
      '',
      '  async refresh() {}',
      '}',
      '',
    ].join('\n'),
  )

  expect(read('test/objects/live_scores_test.ts')).toContain(
    'const object = LiveScores.get()',
  )

  expect(read('test/objects/live_scores_test.ts')).toContain(
    'expect(await object.today()).toBeUndefined()',
  )

  expect(read('test/objects/live_scores_test.ts')).toContain(
    'expect(await object.refresh()).toBeUndefined()',
  )

  // Customizing ApplicationObject stays untouched when generating another object.
  write(
    'app/objects/application_object.ts',
    "export class ApplicationObject extends DurableObject {\n  static readonly location = 'weur'\n}\n",
  )

  const empty = await run('g', 'object', 'RateLimiter')
  expect(empty).toMatchObject({ status: 0, stderr: '' })
  expect(empty.stdout).not.toContain('application_object.ts')

  expect(read('app/objects/application_object.ts')).toContain(
    "location = 'weur'",
  )

  expect(read('app/objects/rate_limiter.ts')).toBe(
    'export class RateLimiter extends ApplicationObject {}\n',
  )

  expect(read('test/objects/rate_limiter_test.ts')).toContain(
    'runInObject(\n    RateLimiter,',
  )

  // Conflict handling matches other generators.
  write('app/objects/live_scores.ts', '// Custom object\n')

  const conflict = await run('g', 'object', 'LiveScores', 'today', 'refresh')
  expect(conflict).toMatchObject({ status: 1, stdout: '' })
  expect(conflict.stderr).toContain('app/objects/live_scores.ts')

  const skipped = await run(
    'g',
    'object',
    'LiveScores',
    'today',
    'refresh',
    '--skip',
  )

  expect(skipped).toMatchObject({ status: 0, stderr: '' })
  expect(skipped.stdout).toContain('skip  app/objects/live_scores.ts')
  expect(read('app/objects/live_scores.ts')).toBe('// Custom object\n')

  const forced = await run(
    'g',
    'object',
    'LiveScores',
    'today',
    'refresh',
    '--force',
  )

  expect(forced).toMatchObject({ status: 0, stderr: '' })
  expect(forced.stdout).toContain('overwrite  app/objects/live_scores.ts')
  expect(read('app/objects/live_scores.ts')).toContain('async today()')

  expect(await run('g', 'object', 'ApplicationObject')).toMatchObject({
    status: 1,
    stderr: expect.stringContaining('ApplicationObject'),
  })

  await expectFormat(
    'app/objects/application_object.ts',
    'app/objects/live_scores.ts',
    'test/objects/live_scores_test.ts',
    'app/objects/rate_limiter.ts',
    'test/objects/rate_limiter_test.ts',
  )

  // Both generated tests pass in workerd as written.
  write(
    'vitest.config.ts',
    `import { pistonTest } from ${JSON.stringify(path.join(cli, 'dist/vitest/index.js'))}\nexport default { plugins: [pistonTest()], resolve: { alias: { '@pistonjs/cli/testing': ${JSON.stringify(path.join(cli, 'dist/testing/index.js'))} } } }\n`,
  )

  const testRun = await run('test', 'test/objects/')
  expect(testRun.status, `${testRun.stdout}\n${testRun.stderr}`).toBe(0)
})
