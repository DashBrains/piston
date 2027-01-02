import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { Miniflare } from 'miniflare'
import { type ViteDevServer, createServer } from 'vite'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { openDatabase } from '../src/database/open-database.js'
import { databaseWorkerConfig } from '../src/database/worker-config.js'
import { piston } from '../src/vite/index.js'
import { workerSettings } from '../src/worker-settings.js'
import {
  copyLibrary,
  copyModelsFixture,
  runPiston,
} from './support/models-fixture.js'

let root = ''
let server: ViteDevServer | undefined

beforeEach(() => {
  root = copyModelsFixture()
})

afterEach(async () => {
  await server?.close()
  server = undefined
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

async function develop(): Promise<void> {
  const dev = await createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [piston()],
    server: { port: 0 },
  })

  server = dev
  await dev.listen()
}

async function request(query: string): Promise<unknown> {
  const url = server?.resolvedUrls?.local[0]

  if (!url) throw new Error('The server is not listening.')

  const response = await fetch(new URL(query, url))

  if (!response.ok) throw new Error(`The app answered ${response.status}.`)

  return response.json()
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

function openOtherStorage(folder: string): Miniflare {
  return new Miniflare({
    resourcePersistencePath: folder,
    workers: [
      {
        config: {
          name: 'storage-check',
          compatibilityDate: workerSettings.compatibilityDate,
          exports: {
            Counter: { type: 'durable-object', storage: 'sqlite' },
          },
          env: {
            CACHE: { type: 'kv', id: 'cache-ns' },
            UPLOADS: { type: 'r2', name: 'uploads-bucket' },
            COUNTER: {
              type: 'durable-object',
              worker: 'storage-check',
              exportName: 'Counter',
            },
          },
          manifest: {
            mainModule: 'worker.js',
            modules: {
              'worker.js': {
                type: 'esm',
                contents: `
                  export class Counter {
                    constructor(state) { this.state = state }
                    async fetch(request) {
                      if (request.method === 'POST') {
                        await this.state.storage.put('hits', 42)
                        return new Response('saved')
                      }
                      return new Response(String(await this.state.storage.get('hits')))
                    }
                  }
                  export default { fetch() { return new Response('ok') } }
                `,
              },
            },
          },
        },
      },
    ],
  })
}

test('db reset empties tables, views and triggers, resets IDs, keeps other storage and prints one line', async () => {
  copyLibrary(root)
  await generateAndMigrate()

  const { worker, binding } = await databaseWorkerConfig(root)
  const folder = path.join(root, '.cloudflare/state/v3')

  const storage = openOtherStorage(folder)

  try {
    const kv = await storage.getKVNamespace('CACHE')
    await kv.put('theme', 'dark')

    const r2 = await storage.getR2Bucket('UPLOADS')
    await r2.put('avatar.txt', 'kept-file')

    const ns = await storage.getDurableObjectNamespace('COUNTER')
    const stub = ns.get(ns.idFromName('main'))

    expect(
      await (await stub.fetch('https://do.test/', { method: 'POST' })).text(),
    ).toBe('saved')
  } finally {
    await storage.dispose()
  }

  const { database, close } = await openDatabase({
    worker,
    id: binding.id,
    folder,
  })

  try {
    await database.batch([
      database.prepare('CREATE VIRTUAL TABLE book_search USING fts5(title)'),
      database.prepare(
        "INSERT INTO authors (id, name, created_at, updated_at) VALUES (1, 'Old Author', 1, 1)",
      ),
      database.prepare(
        "INSERT INTO books (id, title, author_id, created_at, updated_at) VALUES (1, 'Old Book', 1, 1, 1)",
      ),
      database.prepare(
        "INSERT INTO posts (id, title, body, created_at, updated_at) VALUES (1, 'First', NULL, 1, 1)",
      ),
      database.prepare(
        "INSERT INTO posts (id, title, body, created_at, updated_at) VALUES (2, 'Second', NULL, 1, 1)",
      ),
      database.prepare('CREATE VIEW post_titles AS SELECT title FROM posts'),
      database.prepare(
        'CREATE TRIGGER posts_touch AFTER INSERT ON posts BEGIN SELECT 1; END',
      ),
    ])
  } finally {
    await close()
  }

  const resetWithoutSeeds = await run('db', 'reset')

  expect(resetWithoutSeeds).toEqual({
    status: 0,
    stdout: 'Reset database and applied 1 migration.',
    stderr: '',
  })

  expect(await queryAll('SELECT id FROM posts')).toEqual([])

  expect(
    await queryAll(
      "SELECT name FROM sqlite_master WHERE type IN ('view', 'trigger') AND name NOT LIKE 'sqlite_%'",
    ),
  ).toEqual([])

  write(
    'db/seeds.ts',
    [
      "await Post.create({ title: 'Fresh post' })",
      "const author = await Author.create({ name: 'Grace' })",
      "await Book.create({ title: 'Compilers', authorId: author.id })",
    ].join('\n'),
  )

  const resetWithSeeds = await run('db', 'reset')

  expect(resetWithSeeds).toEqual({
    status: 0,
    stdout: 'Reset database, applied 1 migration and seeded from db/seeds.ts.',
    stderr: '',
  })

  expect(
    await queryAll<{ id: number; title: string }>(
      'SELECT id, title FROM posts',
    ),
  ).toEqual([{ id: 1, title: 'Fresh post' }])

  const check = openOtherStorage(folder)

  try {
    const kv = await check.getKVNamespace('CACHE')
    expect(await kv.get('theme')).toBe('dark')

    const r2 = await check.getR2Bucket('UPLOADS')
    expect(await (await r2.get('avatar.txt'))?.text()).toBe('kept-file')

    const ns = await check.getDurableObjectNamespace('COUNTER')
    const stub = ns.get(ns.idFromName('main'))
    expect(await (await stub.fetch('https://do.test/')).text()).toBe('42')
  } finally {
    await check.dispose()
  }

  const remote = await run('db', 'reset', 'production')
  expect(remote.status).toBe(2)
})

test('db seed and db reset work while vite dev runs on the same local state', async () => {
  await generateAndMigrate()
  write('db/seeds.ts', "await Post.create({ title: 'Seeded live' })\n")

  await develop()
  expect(await request('/')).toEqual({ hasTable: true })

  const seeded = await run('db', 'seed')

  expect(seeded).toEqual({
    status: 0,
    stdout: 'Seeded database from db/seeds.ts.',
    stderr: '',
  })

  expect(await request('/?id=1')).toMatchObject({
    id: 1,
    title: 'Seeded live',
  })

  expect(await request('/?title=FromDev')).toMatchObject({
    id: 2,
    title: 'FromDev',
  })

  const resetResult = await run('db', 'reset')

  expect(resetResult).toEqual({
    status: 0,
    stdout: 'Reset database, applied 1 migration and seeded from db/seeds.ts.',
    stderr: '',
  })

  expect(await request('/?id=1')).toMatchObject({
    id: 1,
    title: 'Seeded live',
  })

  const url = server?.resolvedUrls?.local[0]
  expect(url).toBeDefined()
  const deleted = await fetch(new URL('/?id=2', url))
  expect(deleted.status).toBe(404)
})

test('db reset stops with a clear message while vite dev runs on an app with Durable Objects, and succeeds after it stops', async () => {
  const manifest = JSON.parse(
    readFileSync(path.join(root, 'package.json'), 'utf8'),
  ) as { dependencies: Record<string, string> }

  manifest.dependencies['@pistonjs/objects'] = 'workspace:*'
  write('package.json', `${JSON.stringify(manifest, null, 2)}\n`)

  write(
    'app/objects/application_object.ts',
    'export class ApplicationObject extends DurableObject {}\n',
  )

  write(
    'app/objects/counter.ts',
    `export class Counter extends ApplicationObject {
  increment(): number {
    const next = (this.ctx.storage.kv.get<number>('count') ?? 0) + 1
    this.ctx.storage.kv.put('count', next)

    return next
  }

  read(): number {
    return this.ctx.storage.kv.get<number>('count') ?? 0
  }
}
`,
  )

  write(
    'config/routes.ts',
    `export default routes((r) => {
  r.get('/inc', async (c) => c.json({ count: await Counter.get().increment() }))
  r.get('/read', async (c) => c.json({ count: await Counter.get().read() }))
})
`,
  )

  await generateAndMigrate()
  write('db/seeds.ts', 'await Counter.get().increment()\n')

  await develop()
  expect(await request('/inc')).toEqual({ count: 1 })
  expect(await request('/inc')).toEqual({ count: 2 })

  const blocked = await run('db', 'reset')
  expect(blocked.status).toBe(1)
  expect(blocked.stdout).toBe('')

  expect(blocked.stderr).toContain(
    'Local Durable Objects are in use. Stop piston dev',
  )

  // Nothing was changed while the dev server was running.
  expect(await request('/read')).toEqual({ count: 2 })

  await server?.close()
  server = undefined

  const cleared = await run('db', 'reset')

  expect(cleared).toEqual({
    status: 0,
    stdout:
      'Reset database, cleared Durable Objects, applied 1 migration and seeded from db/seeds.ts.',
    stderr: '',
  })

  await develop()
  expect(await request('/read')).toEqual({ count: 1 })
})
