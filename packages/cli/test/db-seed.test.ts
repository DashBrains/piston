import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { openDatabase } from '../src/database/open-database.js'
import { databaseWorkerConfig } from '../src/database/worker-config.js'
import {
  copyLibrary,
  copyModelsFixture,
  fixtures,
  runPiston,
} from './support/models-fixture.js'

const postModel = readFileSync(
  path.join(fixtures, 'models/app/models/post.ts'),
  'utf8',
)

let root = ''

beforeEach(() => {
  root = copyModelsFixture()
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function run(...args: string[]) {
  return runPiston(root, args)
}

function write(file: string, contents: string): void {
  const fullPath = path.join(root, file)
  mkdirSync(path.dirname(fullPath), { recursive: true })
  writeFileSync(fullPath, contents)
}

async function generateAndMigrate(): Promise<void> {
  const generated = await run('generate', 'migration')
  expect(generated.status, generated.stderr).toBe(0)

  const migrated = await run('db', 'migrate')
  expect(migrated.status, migrated.stderr).toBe(0)
}

async function queryAll<Row>(sql: string): Promise<Row[]> {
  const { worker, binding } = await databaseWorkerConfig(root)

  const { database, close } = await openDatabase({
    worker,
    id: binding.id,
    folder: path.join(root, '.cloudflare/state/v3'),
  })

  try {
    const { results } = await database.prepare(sql).all<Row>()

    return results
  } finally {
    await close()
  }
}

test('db seed exits 0 when db/seeds.ts is missing', async () => {
  expect(await run('db', 'seed')).toEqual({
    status: 0,
    stdout: 'No db/seeds.ts file.',
    stderr: '',
  })
})

test('db seed stops and names piston db migrate when migrations are pending', async () => {
  write('db/seeds.ts', "await Post.create({ title: 'Should not run' })\n")

  const generated = await run('generate', 'migration')
  expect(generated.status, generated.stderr).toBe(0)

  const beforeMigrate = await run('db', 'seed')
  expect(beforeMigrate.status).toBe(1)
  expect(beforeMigrate.stdout).toBe('')
  expect(beforeMigrate.stderr).toContain('1 pending migration')
  expect(beforeMigrate.stderr).toContain('piston db migrate')

  expect((await run('db', 'migrate')).status).toBe(0)

  write(
    'db/migrate/20990101000000_extra.sql',
    'CREATE TABLE notes (id INTEGER PRIMARY KEY);',
  )

  const afterExtra = await run('db', 'seed')
  expect(afterExtra.status).toBe(1)
  expect(afterExtra.stderr).toContain('1 pending migration')
  expect(afterExtra.stderr).toContain('piston db migrate')
  expect(await queryAll('SELECT id FROM posts')).toEqual([])
})

test('db seed runs top-level await in workerd with autoloaded classes, explicit imports and Workers APIs', async () => {
  copyLibrary(root)

  write(
    'app/models/post.ts',
    postModel.replace(
      '{}',
      `{
  static workerRuntimeName(): string {
    const pair = new WebSocketPair()
    return Object.keys(pair).length === 2 ? 'workerd' : 'other'
  }
}`,
    ),
  )

  await generateAndMigrate()

  write(
    'db/seeds.ts',
    [
      "import { Post } from '../app/models/post.js'",
      'const runtime = Post.workerRuntimeName()',
      'const post = await Post.create({ title: `From ${runtime}` })',
      "const author = await Author.create({ name: 'Ada' })",
      'await Book.create({ title: `Book for ${post.id}`, authorId: author.id })',
      'const rows = await db().$client.prepare("SELECT count(*) AS count FROM posts").first<{ count: number }>()',
      'if (rows?.count !== 1) throw new Error("Expected 1 post")',
      "console.log('Created %s', post.title)",
      "console.warn('No covers yet')",
    ].join('\n'),
  )

  const seeded = await run('db', 'seed')

  expect(seeded).toEqual({
    status: 0,
    stdout: 'Created From workerd\nSeeded database from db/seeds.ts.',
    stderr: 'No covers yet',
  })

  expect(await queryAll<{ title: string }>('SELECT title FROM posts')).toEqual([
    { title: 'From workerd' },
  ])

  expect(await queryAll<{ title: string }>('SELECT title FROM books')).toEqual([
    { title: 'Book for 1' },
  ])
})

test('a failing seed names the file and line, exits 1 and keeps earlier rows', async () => {
  await generateAndMigrate()

  write(
    'db/seeds.ts',
    [
      '// Keeps line numbers aligned across TypeScript transforms.',
      'interface SeedInput { readonly title: string }',
      'const first: SeedInput = { title: "Saved before error" }',
      'await Post.create(first)',
      '',
      'throw new Error("Seed exploded")',
    ].join('\n'),
  )

  const failed = await run('db', 'seed')
  expect(failed.status).toBe(1)
  expect(failed.stdout).toBe('')
  expect(failed.stderr).toContain('db/seeds.ts:6')
  expect(failed.stderr).toContain('Seed exploded')

  expect(await queryAll<{ title: string }>('SELECT title FROM posts')).toEqual([
    { title: 'Saved before error' },
  ])

  write(
    'db/seeds.ts',
    ['const ok = true', 'if (ok) {', '  await Post.find(999)', '}'].join('\n'),
  )

  const missing = await run('db', 'seed')
  expect(missing.status).toBe(1)
  expect(missing.stderr).toContain('db/seeds.ts:3')

  write(
    'db/seed-data.ts',
    'export function fail(): never {\n  throw new Error("Helper failed")\n}\n',
  )

  write('db/seeds.ts', "import { fail } from './seed-data'\n\nfail()\n")

  const helper = await run('db', 'seed')
  expect(helper.stderr).toContain('db/seed-data.ts:2')

  write('db/seeds.ts', 'const a = 1\nconst broken = (\n')

  const syntax = await run('db', 'seed')
  expect(syntax.status).toBe(1)
  expect(syntax.stderr).toContain('db/seeds.ts:2')
})

test('a seed validation error names the file and line even on line 1 or through helpers', async () => {
  write(
    'app/models/user.ts',
    [
      'export class User extends ApplicationModel.fields({',
      '  email: string().required().unique(),',
      '  name: string().required(),',
      '}) {}',
      '',
    ].join('\n'),
  )

  await generateAndMigrate()

  write(
    'db/seeds.ts',
    [
      "await User.create({ email: 'taken@example.com', name: 'First' })",
      "await User.create({ email: 'taken@example.com', name: 'Second' })",
    ].join('\n'),
  )

  const duplicate = await run('db', 'seed')
  expect(duplicate.status).toBe(1)
  expect(duplicate.stdout).toBe('')

  expect(duplicate.stderr).toBe(
    'db/seeds.ts:2: User is invalid. email: Already taken.',
  )

  write('db/seeds.ts', "await User.create({ email: '', name: '' })\n")

  const invalid = await run('db', 'seed')
  expect(invalid.status).toBe(1)

  expect(invalid.stderr).toBe(
    'db/seeds.ts:1: User is invalid. email: Required. name: Required.',
  )

  write(
    'db/seeds.ts',
    [
      'async function step1() { return await step2() }',
      'async function step2() { return await step3() }',
      'async function step3() { return await step4() }',
      'async function step4() { return await step5() }',
      "async function step5() { await User.create({ email: 'taken@example.com', name: 'Deep' }) }",
      'await step1()',
    ].join('\n'),
  )

  const deep = await run('db', 'seed')
  expect(deep.status).toBe(1)

  expect(deep.stderr).toBe(
    'db/seeds.ts:5: User is invalid. email: Already taken.',
  )
})

test('TypeScript checks db/seeds.ts with the generated names', async () => {
  await generateAndMigrate()

  write(
    'tsconfig.json',
    JSON.stringify({
      extends: '../../../../../examples/blog/tsconfig.json',
      include: ['app', 'config', 'db', 'test', '.piston/**/*'],
    }),
  )

  write('db/seeds.ts', "await Post.create({ title: 'Typed' })\n")
  expect((await run('db', 'seed')).status).toBe(0)

  const cliDir = path.join(import.meta.dirname, '..')

  const bins = [cliDir, path.join(cliDir, '../..')].map((folder) =>
    path.join(folder, 'node_modules/.bin'),
  )

  const env = {
    ...process.env,
    NO_COLOR: '1',
    PATH: [...bins, process.env.PATH].join(path.delimiter),
  }

  const valid = spawnSync('tsc', ['--noEmit'], {
    cwd: root,
    encoding: 'utf8',
    env,
    timeout: 25_000,
  })

  expect(valid.status, valid.stdout + valid.stderr).toBe(0)

  write('db/seeds.ts', 'await Post.create({ title: 123 })\n')

  const invalid = spawnSync('tsc', ['--noEmit'], {
    cwd: root,
    encoding: 'utf8',
    env,
    timeout: 25_000,
  })

  expect(invalid.status).not.toBe(0)
  expect(invalid.stdout).toContain('db/seeds.ts')
})

test('db seed follows the aliases and envDir of vite.config.ts without starting its plugins', async () => {
  write(
    'cloudflare.config.ts',
    `export default { worker: { name: 'seeded', compatibilityDate: '2026-12-16', env: { SUFFIX: { type: 'secret' } } } }\n`,
  )

  await generateAndMigrate()

  write('db/data/titles.ts', "export const initialTitle = 'Aliased seed'\n")

  write(
    'vite.config.ts',
    [
      'export default {',
      "  envDir: 'settings',",
      '  resolve: {',
      `    alias: { '@seed-data': ${JSON.stringify(path.join(root, 'db/data'))} },`,
      '  },',
      '  plugins: [{',
      "    name: 'must-not-start',",
      '    config() {',
      "      throw new Error('User Vite plugins must not run during db seed')",
      '    },',
      '  }],',
      '}',
      '',
    ].join('\n'),
  )

  write('settings/.env', 'SUFFIX="from settings"\n')

  write(
    'db/seeds.ts',
    [
      "import { env } from 'cloudflare:workers'",
      "import { initialTitle } from '@seed-data/titles'",
      'await Post.create({ title: `${initialTitle} ${env.SUFFIX}` })',
    ].join('\n'),
  )

  const seeded = await run('db', 'seed')

  expect(seeded).toEqual({
    status: 0,
    stdout: 'Seeded database from db/seeds.ts.',
    stderr: '',
  })

  expect(await queryAll<{ title: string }>('SELECT title FROM posts')).toEqual([
    { title: 'Aliased seed from settings' },
  ])
})

test('db seed runs jobs enqueued by db/seeds.ts and fails when a job fails', async () => {
  const manifest = JSON.parse(
    readFileSync(path.join(root, 'package.json'), 'utf8'),
  ) as { dependencies: Record<string, string> }

  manifest.dependencies['@pistonjs/jobs'] = 'workspace:*'
  write('package.json', `${JSON.stringify(manifest, null, 2)}\n`)

  write(
    'app/jobs/application_job.ts',
    'export class ApplicationJob extends Job {}\n',
  )

  write(
    'app/jobs/seed_post_job.ts',
    [
      "import * as z from 'zod'",
      '',
      'export class SeedPostJob extends ApplicationJob.args({',
      '  title: z.string(),',
      '  followUp: z.string().optional(),',
      '  fail: z.boolean().optional(),',
      '}) {',
      '  async perform(): Promise<void> {',
      "    if (this.args.fail) throw new Error('Seed job exploded')",
      '',
      '    await Post.create({ title: this.args.title })',
      '',
      '    if (this.args.followUp !== undefined) {',
      '      await SeedPostJob.later({ title: this.args.followUp })',
      '    }',
      '  }',
      '}',
      '',
    ].join('\n'),
  )

  await generateAndMigrate()

  write(
    'db/seeds.ts',
    "await SeedPostJob.later({ title: 'From seed job', followUp: 'From child job' })\n",
  )

  const seeded = await run('db', 'seed')

  expect(seeded).toEqual({
    status: 0,
    stdout: 'Seeded database from db/seeds.ts.',
    stderr: '',
  })

  expect(
    await queryAll<{ title: string }>('SELECT title FROM posts ORDER BY id'),
  ).toEqual([{ title: 'From seed job' }, { title: 'From child job' }])

  write(
    'db/seeds.ts',
    "await SeedPostJob.later({ title: 'Broken', fail: true })\n",
  )

  const failed = await run('db', 'seed')
  expect(failed.status).toBe(1)
  expect(failed.stdout).toBe('')
  expect(failed.stderr).toContain('app/jobs/seed_post_job.ts:9')
  expect(failed.stderr).toContain('Seed job exploded')
})
