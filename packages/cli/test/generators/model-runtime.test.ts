import { execFile } from 'node:child_process'
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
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

test('the CLI generates models, factories and migrations that run in workerd', async () => {
  const result = await run(
    'generate',
    'model',
    'BlogPost',
    'title:string:required:min=5:max=120',
    'slug:string:required:unique:max=4',
    'code:string:unique:min=4:max=4',
    'tagline:string:min=20:max=40',
    'body:text:unique',
    'views:integer:default=0',
    'rank:integer:unique:min=5:max=12',
    'offset:integer:unique:max=-1',
    'ratio:float:unique:min=0:max=1',
    'score:float:unique:min=-0.5:max=0.5',
    'published_at:datetime:unique',
    'published:boolean:default=false',
    'featured:boolean:unique',
    'password:password:required',
    'post:references=Post',
  )

  expect(result).toMatchObject({ status: 0, stderr: '' })
  expect(result.stdout).toContain('Run piston db migrate')
  const migrations = readdirSync(path.join(root, 'db/migrate'))

  expect(read(`db/migrate/${migrations[0]}`)).toContain(
    'CREATE TABLE `blog_posts`',
  )

  expect(read(`db/migrate/${migrations[0]}`)).toContain(
    '`password` text NOT NULL',
  )

  expect(read(model)).toContain('password: password().required()')

  expect(read('db/schema.json')).toContain('"blog_posts"')

  expect(read(factory)).toContain(
    'export const BlogPostFactory = factory(BlogPost',
  )

  expect(read(factory)).not.toContain('postId')
  expect(read(factory)).not.toContain('featured')
  expect(read(factory)).toContain("password: 'sample password'")

  const review = await run(
    'generate',
    'model',
    'Review',
    'primary:references=BlogPost:required',
    'secondary:references=BlogPost:required:unique',
    'post:references=Post',
    'notes:text',
  )

  expect(review).toMatchObject({ status: 0, stderr: '' })

  const reviewFactory = read('test/factories/review_factory.ts')

  expect(reviewFactory).toContain(
    'primaryId: values.primaryId ?? (await BlogPostFactory.create()).id,',
  )

  expect(reviewFactory).toContain(
    'secondaryId: values.secondaryId ?? (await BlogPostFactory.create()).id,',
  )

  expect(reviewFactory).not.toContain('postId')

  const reviewTest = read('test/models/review_test.ts')
  expect(reviewTest).not.toContain('test.todo')

  const emptyTag = await run('generate', 'model', 'EmptyTag')
  expect(emptyTag).toMatchObject({ status: 0, stderr: '' })

  await expectFormat(
    model,
    modelTest,
    factory,
    'app/models/review.ts',
    'test/models/review_test.ts',
    'test/factories/review_factory.ts',
    'app/models/empty_tag.ts',
    'test/models/empty_tag_test.ts',
    'test/factories/empty_tag_factory.ts',
  )

  expect(await run('db', 'migrate')).toMatchObject({ status: 0, stderr: '' })

  write(
    'test/models/generated_factories_test.ts',
    [
      "import { expect, test } from 'vitest'",
      "import { sql } from 'drizzle-orm'",
      '',
      "test('BlogPostFactory creates three unique records', async () => {",
      '  const posts = await BlogPostFactory.createMany(3)',
      '  expect(posts).toHaveLength(3)',
      '  expect(new Set(posts.map(({ slug }) => slug)).size).toBe(3)',
      '  const [saved] = await db().all<{ password: string }>(sql`select password from blog_posts order by id limit 1`)',
      '  expect(saved?.password).toMatch(/^\\$scrypt\\$ln=8,r=8,p=1\\$/)',
      "  expect(await posts[0]?.password.matches('sample password')).toBe(true)",
      '  expect(new Set(posts.map(({ code }) => code)).size).toBe(3)',
      '  expect(new Set(posts.map(({ rank }) => rank)).size).toBe(3)',
      '  expect(new Set(posts.map(({ ratio }) => ratio)).size).toBe(3)',
      '  expect(',
      '    new Set(posts.map(({ publishedAt }) => publishedAt?.getTime())).size,',
      '  ).toBe(3)',
      '})',
      '',
      "test('ReviewFactory and EmptyTagFactory support createMany(3) and overrides', async () => {",
      '  const reviews = await ReviewFactory.createMany(3)',
      '  expect(reviews).toHaveLength(3)',
      '  expect(await BlogPost.count()).toBe(6)',
      '',
      '  const reused = await ReviewFactory.create({',
      '    primaryId: reviews[0]?.primaryId,',
      '  })',
      '  expect(reused.primaryId).toBe(reviews[0]?.primaryId)',
      '  expect(await BlogPost.count()).toBe(7)',
      '',
      '  const tags = await EmptyTagFactory.createMany(3)',
      '  expect(tags).toHaveLength(3)',
      '})',
      '',
    ].join('\n'),
  )

  write(
    'vitest.config.ts',
    [
      "import { pistonTest } from '" +
        path.join(cli, 'dist/vitest/index.js') +
        "'",
      '',
      'export default {',
      '  plugins: [pistonTest()],',
      '  resolve: {',
      '    alias: {',
      `      '@pistonjs/cli/testing': ${JSON.stringify(path.join(cli, 'dist/testing/index.js'))},`,
      '    },',
      '  },',
      '}',
      '',
    ].join('\n'),
  )

  const tsconfig = JSON.parse(read('tsconfig.json')) as {
    include: string[]
    compilerOptions?: Record<string, unknown>
  }

  write(
    'tsconfig.json',
    JSON.stringify({
      ...tsconfig,
      compilerOptions: {
        ...tsconfig.compilerOptions,
        paths: {
          '@pistonjs/cli/testing': ['../../../dist/testing/index.d.ts'],
        },
      },
      include: [...tsconfig.include, 'test/.piston/names.ts'],
    }),
  )

  const vitest = path.join(cli, 'node_modules/vitest/vitest.mjs')

  const tested = await run('test', '--maxWorkers=3')

  expect(tested).toMatchObject({ status: 0, stderr: '' })
  expect(tested.stdout).toMatch(/7 passed/)

  const tsc = path.join(cli, 'node_modules/typescript/bin/tsc')

  await exec(process.execPath, [tsc, '--noEmit', '-p', root], {
    cwd: cli,
    timeout: 15_000,
  })

  // Dropping a field from a model must cause its generated test to fail.
  write(
    'app/models/review.ts',
    read('app/models/review.ts').replace('  notes: text(),\n', ''),
  )

  await expect(
    exec(
      process.execPath,
      [vitest, 'run', 'test/models/review_test.ts', '--maxWorkers=3'],
      {
        cwd: root,
        timeout: 20_000,
      },
    ),
  ).rejects.toThrow()

  write(
    'vite.config.ts',
    [
      "import { piston } from '" + path.join(cli, 'dist/vite/index.js') + "'",
      '',
      'export default { plugins: [piston()] }',
      '',
    ].join('\n'),
  )

  const vite = path.join(cli, 'node_modules/vite/bin/vite.js')
  await exec(process.execPath, [vite, 'build'], { cwd: root, timeout: 20_000 })
}, 60_000)
