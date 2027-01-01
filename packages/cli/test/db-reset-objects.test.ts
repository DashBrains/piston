import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { Miniflare, Response as MiniflareResponse } from 'miniflare'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { openDatabase } from '../src/database/open-database.js'
import { databaseWorkerConfig } from '../src/database/worker-config.js'
import { workerSettings } from '../src/worker-settings.js'
import { fixtures, runPiston } from './support/models-fixture.js'

const workerName = 'reset-objects-app'
let root = ''

beforeEach(() => {
  root = mkdtempSync(path.join(fixtures, 'copy-db-reset-objects-'))

  for (const folder of ['app/models', 'app/objects', 'config']) {
    mkdirSync(path.join(root, folder), { recursive: true })
  }

  write(
    'package.json',
    JSON.stringify({
      name: workerName,
      type: 'module',
      dependencies: {
        '@pistonjs/core': 'workspace:*',
        '@pistonjs/database': 'workspace:*',
        '@pistonjs/objects': 'workspace:*',
      },
    }),
  )

  write(
    'app/models/application_model.ts',
    'export class ApplicationModel extends Model {}\n',
  )

  write(
    'app/models/item.ts',
    'export class Item extends ApplicationModel.fields({ name: string() }) {}\n',
  )

  write(
    'app/objects/application_object.ts',
    'export class ApplicationObject extends DurableObject {}\n',
  )

  write(
    'app/objects/store.ts',
    `export class Store extends ApplicationObject {
  static lookup = ['domain'] as const
  static models = [Item]

  async addItem(name: string): Promise<string> {
    const item = await Item.create({ name })
    this.ctx.storage.kv.put('last', name)
    await this.ctx.storage.setAlarm(Date.now() + 60_000)

    return item.name
  }

  async summary(): Promise<{ items: string[]; last: string | undefined; hasAlarm: boolean }> {
    const items = (await Item.order('id')).map(({ name }) => name)
    const last = this.ctx.storage.kv.get<string>('last')
    const hasAlarm = (await this.ctx.storage.getAlarm()) !== null

    return { items, last, hasAlarm }
  }

  alarm(): void {}
}
`,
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

  write('config/routes.ts', 'export default routes(() => {})\n')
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

function sqliteIds(folder: string): string[] {
  if (!existsSync(folder)) return []

  return readdirSync(folder)
    .filter((entry) => entry.endsWith('.sqlite') && entry !== 'metadata.sqlite')
    .sort()
}

function openSharedStateWorkers(folder: string): Miniflare {
  const peerWorker = `${workerName}-admin`

  return new Miniflare({
    resourcePersistencePath: folder,
    enableDevRegistry: false,
    workers: [
      {
        config: {
          name: peerWorker,
          compatibilityDate: workerSettings.compatibilityDate,
          exports: {
            Store: { type: 'durable-object', storage: 'sqlite' },
          },
          env: {
            CACHE: { type: 'kv', id: 'cache-ns' },
            UPLOADS: { type: 'r2', name: 'uploads-bucket' },
            STORE: {
              type: 'durable-object',
              worker: peerWorker,
              exportName: 'Store',
            },
          },
          manifest: {
            mainModule: 'worker.js',
            modules: {
              'worker.js': {
                type: 'esm',
                contents: `
                  export class Store {
                    constructor(state) { this.state = state }
                    async fetch(request) {
                      if (request.method === 'POST') {
                        await this.state.storage.put('owner', 'peer-worker')
                        return new Response('saved')
                      }
                      return new Response(String(await this.state.storage.get('owner')))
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

test('db reset clears registered and named Durable Objects, keeps other Workers and storage intact, and seeds cleanly after', async () => {
  await generateAndMigrate()

  const folder = path.join(root, '.cloudflare/state/v3')
  const doFolder = path.join(folder, 'do')
  const storeDir = path.join(doFolder, `${workerName}-Store`)
  const counterDir = path.join(doFolder, `${workerName}-Counter`)

  // Seed initial state in registered and named Durable Objects.
  write(
    'db/seeds.ts',
    `const store = await Store.create({ domain: 'old.example' })
await store.addItem('Old wrench')
await Counter.get().increment()
await Counter.named('visits').increment()
await Counter.named('visits').increment()
`,
  )

  const initialSeed = await run('db', 'seed')
  expect(initialSeed.status, initialSeed.stderr).toBe(0)

  const initialRegistry = await queryAll<{ uuid: string; lookup: string }>(
    'SELECT uuid, lookup FROM registered_objects',
  )

  expect(initialRegistry).toHaveLength(1)
  const oldUuid = initialRegistry[0]?.uuid ?? ''
  expect(oldUuid).not.toBe('')

  expect(sqliteIds(storeDir)).toHaveLength(1)
  expect(sqliteIds(counterDir)).toHaveLength(2)

  // Write KV, R2, cache and a prefix-overlapping peer Worker's DO into the same state directory.
  const other = openSharedStateWorkers(folder)

  try {
    const kv = await other.getKVNamespace('CACHE')
    await kv.put('theme', 'dark')

    const r2 = await other.getR2Bucket('UPLOADS')
    await r2.put('objects/old/avatar.txt', 'kept-in-r2')

    const caches = await other.getCaches()

    await caches.default.put(
      'https://cache.test/item',
      new MiniflareResponse('cached', {
        headers: { 'Cache-Control': 'max-age=3600' },
      }),
    )

    const ns = await other.getDurableObjectNamespace('STORE')
    const stub = ns.get(ns.idFromName('main'))

    expect(
      await (await stub.fetch('https://do.test/', { method: 'POST' })).text(),
    ).toBe('saved')
  } finally {
    await other.dispose()
  }

  // Reset without seeds first: DO directories for this Worker must be gone.
  rmSync(path.join(root, 'db/seeds.ts'))

  const resetWithoutSeeds = await run('db', 'reset')

  expect(resetWithoutSeeds).toEqual({
    status: 0,
    stdout: 'Reset database, cleared Durable Objects and applied 1 migration.',
    stderr: '',
  })

  expect(existsSync(storeDir)).toBe(false)
  expect(existsSync(counterDir)).toBe(false)
  expect(await queryAll('SELECT id FROM registered_objects')).toEqual([])

  // Now seed fresh registered and named objects and verify the old data is gone.
  write(
    'db/seeds.ts',
    `const sharedCount = await Counter.get().read()
if (sharedCount !== 0) throw new Error(\`Expected shared counter 0, got \${sharedCount}\`)

const namedCount = await Counter.named('visits').read()
if (namedCount !== 0) throw new Error(\`Expected named counter 0, got \${namedCount}\`)

let oldNotFound = false
try {
  await Store.get(${JSON.stringify(oldUuid)}).summary()
} catch (error) {
  oldNotFound = error instanceof RecordNotFound
}
if (!oldNotFound) throw new Error('Expected RecordNotFound for old registered object')

const fresh = await Store.create({ domain: 'fresh.example' })
await fresh.addItem('Fresh hammer')
const summary = await fresh.summary()
if (summary.items.join(',') !== 'Fresh hammer' || summary.last !== 'Fresh hammer' || !summary.hasAlarm) {
  throw new Error(\`Unexpected fresh store state: \${JSON.stringify(summary)}\`)
}

const nextShared = await Counter.get().increment()
if (nextShared !== 1) throw new Error(\`Expected shared counter 1, got \${nextShared}\`)

const nextVisits = await Counter.named('visits').increment()
if (nextVisits !== 1) throw new Error(\`Expected visits counter 1, got \${nextVisits}\`)
`,
  )

  const resetWithSeeds = await run('db', 'reset')

  expect(resetWithSeeds).toEqual({
    status: 0,
    stdout:
      'Reset database, cleared Durable Objects, applied 1 migration and seeded from db/seeds.ts.',
    stderr: '',
  })

  const freshRegistry = await queryAll<{ uuid: string; lookup: string }>(
    'SELECT uuid, lookup FROM registered_objects',
  )

  expect(freshRegistry).toHaveLength(1)
  expect(freshRegistry[0]?.uuid).not.toBe(oldUuid)
  expect(sqliteIds(counterDir)).toHaveLength(2)

  // Running reset a second time clears the previous seeded objects so only the new store's SQLite file exists.
  write(
    'db/seeds.ts',
    `const sharedCount = await Counter.get().read()
if (sharedCount !== 0) throw new Error(\`Expected shared counter 0, got \${sharedCount}\`)

const fresh = await Store.create({ domain: 'second.example' })
await fresh.addItem('Second hammer')
await Counter.get().increment()
`,
  )

  const secondReset = await run('db', 'reset')

  expect(secondReset).toEqual({
    status: 0,
    stdout:
      'Reset database, cleared Durable Objects, applied 1 migration and seeded from db/seeds.ts.',
    stderr: '',
  })

  const secondRegistry = await queryAll<{ uuid: string }>(
    'SELECT uuid FROM registered_objects',
  )

  expect(secondRegistry).toHaveLength(1)
  expect(secondRegistry[0]?.uuid).not.toBe(freshRegistry[0]?.uuid)
  expect(sqliteIds(storeDir)).toHaveLength(1)
  expect(sqliteIds(counterDir)).toHaveLength(1)

  // Verify KV, R2, cache and the peer Worker's DO are untouched.
  const check = openSharedStateWorkers(folder)

  try {
    const kv = await check.getKVNamespace('CACHE')
    expect(await kv.get('theme')).toBe('dark')

    const r2 = await check.getR2Bucket('UPLOADS')

    expect(await (await r2.get('objects/old/avatar.txt'))?.text()).toBe(
      'kept-in-r2',
    )

    const caches = await check.getCaches()

    expect(
      await (await caches.default.match('https://cache.test/item'))?.text(),
    ).toBe('cached')

    const ns = await check.getDurableObjectNamespace('STORE')
    const stub = ns.get(ns.idFromName('main'))

    expect(await (await stub.fetch('https://do.test/')).text()).toBe(
      'peer-worker',
    )
  } finally {
    await check.dispose()
  }
})

test('an application with only ApplicationObject sees no difference from an app without Durable Objects', async () => {
  rmSync(path.join(root, 'app/objects/store.ts'))
  rmSync(path.join(root, 'app/objects/counter.ts'))
  rmSync(path.join(root, 'app/models/item.ts'))

  write(
    'app/models/note.ts',
    'export class Note extends ApplicationModel.fields({ body: text() }) {}\n',
  )

  await generateAndMigrate()

  const result = await run('db', 'reset')

  expect(result).toEqual({
    status: 0,
    stdout: 'Reset database and applied 1 migration.',
    stderr: '',
  })
})

test('db reset reports cleared Durable Objects on migration and seed failures, and cleans stale server markers', async () => {
  await generateAndMigrate()

  // A stale PID marker from a crashed dev server must not block db reset.
  const markersDir = path.join(root, '.cloudflare/piston-dev')
  mkdirSync(markersDir, { recursive: true })
  const staleMarker = path.join(markersDir, '99999999-stale.pid')
  writeFileSync(staleMarker, '99999999\n')

  write(
    'db/migrate/20990101000000_broken.sql',
    'CREATE TABLE broken (id INTEGER PRIMARY KEY; INVALID SQL',
  )

  const migrationFailure = await run('db', 'reset')
  expect(migrationFailure.status).toBe(1)
  expect(existsSync(staleMarker)).toBe(false)

  expect(migrationFailure.stderr).toContain(
    'The database was emptied, Durable Objects were cleared and 1 of 2 migrations ran.',
  )

  rmSync(path.join(root, 'db/migrate/20990101000000_broken.sql'))

  write('db/seeds.ts', "throw new Error('Seed blew up')\n")

  const seedFailure = await run('db', 'reset')
  expect(seedFailure.status).toBe(1)

  expect(seedFailure.stderr).toContain(
    'The database was emptied, Durable Objects were cleared and 1 migration ran, but db/seeds.ts did not finish.',
  )
})

test('db reset also clears Durable Object exports declared in cloudflare.config.ts', async () => {
  await generateAndMigrate()

  write(
    'cloudflare.config.ts',
    `export default {
  worker: {
    name: ${JSON.stringify(workerName)},
    compatibilityDate: ${JSON.stringify(workerSettings.compatibilityDate)},
    exports: {
      RetiredObject: { type: 'durable-object', state: 'deleted' },
    },
  },
}
`,
  )

  const retiredDir = path.join(
    root,
    '.cloudflare/state/v3/do',
    `${workerName}-RetiredObject`,
  )

  mkdirSync(retiredDir, { recursive: true })
  writeFileSync(path.join(retiredDir, 'metadata.sqlite'), '')

  const result = await run('db', 'reset')

  expect(result).toEqual({
    status: 0,
    stdout: 'Reset database, cleared Durable Objects and applied 1 migration.',
    stderr: '',
  })

  expect(existsSync(retiredDir)).toBe(false)
})
