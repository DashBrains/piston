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

test('the CLI generates a model, factory and migration and the model runs in workerd', async () => {
  const result = await run(
    'generate',
    'model',
    'BlogPost',
    'title:string:required:min=5:max=120',
    'body:text',
    'views:integer:default=0',
    'published_at:datetime:default=2026-01-01T12:30:00Z',
    'published:boolean:default=false',
  )

  expect(result).toMatchObject({ status: 0, stderr: '' })
  expect(result.stdout).toContain('Run piston db migrate')
  const [migration] = readdirSync(path.join(root, 'db/migrate'))
  expect(read(`db/migrate/${migration}`)).toContain('CREATE TABLE `blog_posts`')
  expect(read('db/schema.json')).toContain('"blog_posts"')

  expect(read(factory)).toContain(
    'export const BlogPostFactory = factory(BlogPost',
  )

  await expectFormat(model, modelTest, factory)
  expect(await run('db', 'migrate')).toMatchObject({ status: 0, stderr: '' })

  write(
    'vitest.config.ts',
    [
      "import { pistonTest } from '" +
        path.join(cli, 'dist/vitest/index.js') +
        "'",
      '',
      'export default { plugins: [pistonTest()] }',
      '',
    ].join('\n'),
  )

  // Factories join the application's generated types when the testing API lands.
  write(
    'tsconfig.json',
    JSON.stringify({
      ...JSON.parse(read('tsconfig.json')),
      exclude: ['test/factories'],
    }),
  )

  const vitest = path.join(cli, 'node_modules/vitest/vitest.mjs')

  const tested = await exec(process.execPath, [vitest, 'run'], {
    cwd: root,
    timeout: 20_000,
  })

  expect(tested.stdout).toMatch(/2 passed/)

  const tsc = path.join(cli, 'node_modules/typescript/bin/tsc')

  await exec(process.execPath, [tsc, '--noEmit', '-p', root], {
    cwd: cli,
    timeout: 10_000,
  })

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
})
