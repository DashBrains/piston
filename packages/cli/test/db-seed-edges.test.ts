import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { openDatabase } from '../src/database/open-database.js'
import { seedEndpoint, startSeedServer } from '../src/database/seed.js'
import { databaseWorkerConfig } from '../src/database/worker-config.js'
import { copyModelsFixture, runPiston } from './support/models-fixture.js'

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

test('the seed worker answers only POST on its endpoint and runs once per start', async () => {
  await generateAndMigrate()
  write('db/seeds.ts', "await Post.create({ title: 'Run once' })\n")

  const first = await startSeedServer(root)

  try {
    expect((await fetch(new URL('/', first.url))).status).toBe(404)

    expect(
      (await fetch(new URL('/other', first.url), { method: 'POST' })).status,
    ).toBe(404)

    const wrongMethod = await fetch(new URL(seedEndpoint, first.url))
    expect(wrongMethod.status).toBe(405)
    expect(wrongMethod.headers.get('allow')).toBe('POST')
    expect(await queryAll('SELECT id FROM posts')).toEqual([])

    const ran = await fetch(new URL(seedEndpoint, first.url), {
      method: 'POST',
    })

    expect(ran.status).toBe(200)
    expect(await ran.json()).toEqual({ status: 'ok' })
    expect(await queryAll('SELECT id FROM posts')).toHaveLength(1)

    const duplicate = await fetch(new URL(seedEndpoint, first.url), {
      method: 'POST',
    })

    expect(duplicate.status).toBe(409)
    expect(await queryAll('SELECT id FROM posts')).toHaveLength(1)
  } finally {
    await first.close()
  }

  const second = await startSeedServer(root)

  try {
    const ranAgain = await fetch(new URL(seedEndpoint, second.url), {
      method: 'POST',
    })

    expect(ranAgain.status).toBe(200)
    expect(await queryAll('SELECT id FROM posts')).toHaveLength(2)
  } finally {
    await second.close()
  }
})

test('errors keep file and line numbers with exports and late imports', async () => {
  await generateAndMigrate()

  const cases = [
    {
      code: [
        'export {}',
        "await Post.create({ title: 'Export empty' })",
        "throw new Error('After export empty')",
      ].join('\n'),
      location: 'db/seeds.ts:3',
      message: 'After export empty',
    },
    {
      code: [
        'export type SeedPost = { readonly title: string }',
        "const item: SeedPost = { title: 'Export type' }",
        'await Post.create(item)',
        "throw new Error('After export type')",
      ].join('\n'),
      location: 'db/seeds.ts:4',
      message: 'After export type',
    },
    {
      code: [
        "const title = 'Late import'",
        "import { Post } from '../app/models/post.js'",
        'await Post.create({ title })',
        'await Post.find(999)',
      ].join('\n'),
      location: 'db/seeds.ts:4',
      message: 'Post',
    },
  ]

  for (const { code, location, message } of cases) {
    write('db/seeds.ts', `${code}\n`)

    const failed = await run('db', 'seed')
    expect(failed.status, failed.stderr).toBe(1)
    expect(failed.stdout).toBe('')
    expect(failed.stderr).toContain(location)
    expect(failed.stderr).toContain(message)
  }

  expect(
    await queryAll<{ title: string }>('SELECT title FROM posts ORDER BY id'),
  ).toEqual([
    { title: 'Export empty' },
    { title: 'Export type' },
    { title: 'Late import' },
  ])
})

test('a package that only the seeds import does not restart them on a cold cache', async () => {
  await generateAndMigrate()

  write(
    'node_modules/seed-names/package.json',
    '{ "name": "seed-names", "version": "1.0.0", "main": "index.js" }',
  )

  write('node_modules/seed-names/index.js', "module.exports = ['Ada']\n")

  write(
    'db/seeds.ts',
    [
      "import names from 'seed-names'",
      'interface SeedInput { readonly title: string }',
      "const input: SeedInput = { title: names[0] ?? '' }",
      'await Post.create(input)',
      '// Gives a late restart the time to show.',
      'await new Promise((resolve) => setTimeout(resolve, 1500))',
      "throw new Error('After the wait')",
    ].join('\n'),
  )

  const seeded = await run('db', 'seed')

  expect(seeded.stderr).toContain('db/seeds.ts:7: After the wait')
  expect(await queryAll('SELECT title FROM posts')).toEqual([{ title: 'Ada' }])
})

test('db seed reports a broken routes file before running seeds', async () => {
  const manifest = JSON.parse(
    readFileSync(path.join(root, 'package.json'), 'utf8'),
  ) as { dependencies: Record<string, string> }

  manifest.dependencies['@pistonjs/storage'] = 'workspace:*'
  write('package.json', JSON.stringify(manifest))

  write(
    'config/routes.ts',
    [
      'export default routes((r) => {',
      "  r.use(publicFiles('/media'))",
      "  throw new Error('Routes failed')",
      '})',
    ].join('\n'),
  )

  write('db/seeds.ts', "throw new Error('Seeds should not run')\n")

  expect(await run('db', 'seed')).toEqual({
    status: 1,
    stdout: '',
    stderr: 'config/routes.ts:3: Routes failed',
  })
})
