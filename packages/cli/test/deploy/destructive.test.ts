import { afterEach, beforeEach, expect, test } from 'vitest'
import {
  Application,
  database,
  firstMigration,
  nextMigration,
  selectApplied,
  version,
} from './application.js'

const binding = 'PISTON_OBJECT_MIGRATIONS'
const liveObject = { type: 'durable-object', storage: 'sqlite' }
const deletedObject = { type: 'durable-object', state: 'deleted' }
const firstObjectMigration = '20270101064438_create_products.sql'
const nextObjectMigration = '20270101064439_add_stock.sql'
const dropObjectMigration = '20270101064440_drop_products.sql'
const createProducts = 'CREATE TABLE products (id INTEGER);'
const dropD1Migration = '0001_drop_draft.sql'
const stopped = 'Deployment stopped because it would make destructive changes.'

const allowed =
  'Proceeding with destructive changes because --allow-destructive is set.'

const override = ['--create-resources', '--allow-destructive']
const d1Finding = `  db/migrate/${dropD1Migration} removes column "draft" from table "posts".`
const storeFinding = `  db/objects/store/${dropObjectMigration} removes table "products" in Durable Object class Store.`

const deletionFinding =
  '  Publishing deletes Durable Object class OldStore and permanently erases every instance and its data.'

const objectAdvice =
  'Durable Objects apply these migrations when they wake and cannot undo them. Other instances may still be running the old code.'

const d1Advice = [
  'The live Worker still uses the old D1 tables and columns until the publish step.',
  'First deploy code that stops using the old table or column. Make a required column optional in that deploy if it has no default.',
  'Then deploy the drop. For a rename, add the new name and copy the data before dropping the old one.',
]

let app: Application

beforeEach(() => {
  app = new Application()
})

afterEach(() => app.close())

function objectClass(name: string, folder: string): void {
  app.write(`app/objects/${folder}.ts`, `export class ${name} {}`)
}

function objectSql(folder: string, file: string, sql: string): void {
  app.write(`db/objects/${folder}/${file}`, sql)
}

function objectRecord(latest: Record<string, string>) {
  return { name: binding, type: 'plain_text', text: JSON.stringify(latest) }
}

function expectRecord(latest?: Record<string, string>): void {
  const bindings = app
    .state()
    .live?.bindings.filter(({ name }) => name === binding)

  expect(bindings).toEqual(latest === undefined ? [] : [objectRecord(latest)])
}

function useObjects(): void {
  app.write('package.json', {
    name: 'blog',
    type: 'module',
    dependencies: {
      '@pistonjs/core': '*',
      '@pistonjs/database': '*',
      '@pistonjs/objects': '*',
    },
  })
}

function pendingD1Drop(): string[] {
  const applied = [firstMigration, '0002_add_draft.sql']
  app.useDatabase()

  app.write(
    `db/migrate/${applied[1]}`,
    'ALTER TABLE posts ADD COLUMN draft TEXT;',
  )

  app.write(
    `db/migrate/${dropD1Migration}`,
    'ALTER TABLE posts DROP COLUMN draft;',
  )

  app.prepare({ applied })

  return applied
}

async function expectStopped(lines: readonly string[]): Promise<void> {
  const before = app.state()
  const result = await app.deploy({ args: ['--create-resources'] })

  expect(result.status).toBe(1)

  expect(result.stderr).toBe(
    [stopped, ...lines, 'Pass --allow-destructive to continue.'].join('\n'),
  )

  const { calls, ...after } = app.state()
  const { calls: previous, ...unchanged } = before

  const writes = calls
    .slice(previous.length)
    .filter(
      ({ args }) =>
        args[0] === 'deploy' ||
        args.includes('create') ||
        args.includes('apply'),
    )

  expect(after).toEqual(unchanged)
  expect(writes).toEqual([])
}

async function expectAllowed(lines: readonly string[]): Promise<void> {
  const result = await app.deploy({ args: override })

  expect(result.status).toBe(0)
  expect(result.stderr).toBe('')
  expect(result.stdout).toContain([allowed, ...lines].join('\n'))
  // The decision is made, so the advice is left out.
  expect(result.stdout).not.toContain(d1Advice[0])
  expect(result.stdout).not.toContain(objectAdvice)
}

test('checks D1 in ledger order before it creates a resource or applies a migration', async () => {
  const applied = pendingD1Drop()
  app.prepare({ live: version })
  app.build({ DB: { type: 'd1', id: database.uuid }, BUCKET: { type: 'r2' } })

  await expectStopped([d1Finding, ...d1Advice])
  expect(app.calls()).toContainEqual(selectApplied)

  await expectAllowed([d1Finding])

  expect(app.state().applied).toEqual([
    ...applied,
    dropD1Migration,
    nextMigration,
  ])

  expect(app.state().r2).toEqual([{ name: 'blog-bucket' }])
})

test('records the newest shipped file on every deploy and checks later object migrations', async () => {
  useObjects()
  objectClass('Store', 'store')
  objectClass('Counter', 'counter')
  app.build({}, { exports: { Store: liveObject, Counter: liveObject } })
  objectSql('store', firstObjectMigration, createProducts)
  objectSql('store', '20270101064500_notes.sql', '/* Reserved for later */;')

  expect((await app.deploy()).status).toBe(0)
  expectRecord({ Store: firstObjectMigration })
  expect(JSON.parse(app.read('worker.json')).env).toEqual({})

  objectSql(
    'store',
    nextObjectMigration,
    'ALTER TABLE products ADD COLUMN stock INTEGER;',
  )

  expect((await app.deploy()).status).toBe(0)
  expectRecord({ Store: nextObjectMigration })

  objectSql('store', dropObjectMigration, 'DROP TABLE products;')

  await expectStopped([storeFinding, objectAdvice])
  await expectAllowed([storeFinding])
  expectRecord({ Store: dropObjectMigration })

  const later = await app.deploy()
  expect(later.status).toBe(0)
  expect(later.stdout).not.toContain('destructive changes')
  expectRecord({ Store: dropObjectMigration })
})

test('requires the flag to delete a live class and skips its published tombstone', async () => {
  app.prepare({ live: { ...version, exports: { OldStore: liveObject } } })
  app.build({}, { exports: { OldStore: deletedObject } })

  await expectStopped([deletionFinding])
  await expectAllowed([deletionFinding])

  const later = await app.deploy()
  expect(later.status).toBe(0)
  expect(later.stdout).not.toContain('destructive changes')
  expectRecord()
})

test('reports D1, object SQL, and live class deletions together before any write', async () => {
  pendingD1Drop()
  useObjects()
  objectClass('Store', 'store')
  objectSql('store', firstObjectMigration, createProducts)
  objectSql('store', dropObjectMigration, 'DROP TABLE products;')

  app.prepare({
    live: {
      ...version,
      bindings: [
        { name: 'DB', type: 'd1', database_id: database.uuid },
        objectRecord({ Store: firstObjectMigration }),
      ],
      exports: {
        Store: liveObject,
        OldStore: liveObject,
        Former: deletedObject,
      },
    },
  })

  app.build(
    { DB: { type: 'd1' }, BUCKET: { type: 'r2' } },
    {
      exports: {
        Store: liveObject,
        OldStore: deletedObject,
        Former: deletedObject,
      },
    },
  )

  const findings = [d1Finding, storeFinding, deletionFinding]

  await expectStopped([...findings, ...d1Advice, objectAdvice])
  await expectAllowed(findings)
})

test('continues the record under the new class and migration folder on rename', async () => {
  useObjects()
  objectClass('Shop', 'shop')
  objectSql('shop', firstObjectMigration, createProducts)
  objectSql('shop', dropObjectMigration, 'DROP TABLE products;')

  app.prepare({
    live: {
      ...version,
      bindings: [objectRecord({ Store: firstObjectMigration })],
      exports: { Store: liveObject },
    },
  })

  app.build(
    {},
    {
      exports: {
        Shop: liveObject,
        Store: { ...liveObject, state: 'renamed', renamedTo: 'Shop' },
      },
    },
  )

  const finding = `  db/objects/shop/${dropObjectMigration} removes table "products" in Durable Object class Shop.`
  await expectStopped([finding, objectAdvice])
  await expectAllowed([finding])
  expectRecord({ Shop: dropObjectMigration })
})

test.each([
  { description: 'without a binding', bindings: [] },
  {
    description: 'without a class entry',
    bindings: [objectRecord({ Counter: firstObjectMigration })],
  },
])('starts tracking a live object $description', async ({ bindings }) => {
  useObjects()
  objectClass('Store', 'store')
  objectSql('store', firstObjectMigration, createProducts)
  objectSql('store', dropObjectMigration, 'DROP TABLE products;')

  app.prepare({
    live: { ...version, bindings, exports: { Store: liveObject } },
  })

  app.build({}, { exports: { Store: liveObject } })

  const result = await app.deploy()
  expect(result.status).toBe(0)
  expect(result.stdout).not.toContain('destructive changes')
  expectRecord({ Store: dropObjectMigration })
})

test('deploys additions to D1 and writes no object record without SQL files', async () => {
  app.useDatabase()
  useObjects()
  objectClass('Store', 'store')

  app.prepare({
    live: { ...version, exports: { Store: liveObject } },
    applied: [firstMigration],
  })

  app.build(
    { DB: { type: 'd1', id: database.uuid } },
    { exports: { Store: liveObject } },
  )

  const added = '20270101000002_create_comments.sql'
  app.write(`db/migrate/${added}`, 'CREATE TABLE comments (id INTEGER);')

  const result = await app.deploy()
  expect(result.status).toBe(0)
  expect(result.stdout).not.toContain('destructive changes')
  expect(app.state().applied).toEqual([firstMigration, nextMigration, added])
  expectRecord()
})

test('reserves the migration binding name even when allowing destructive changes', async () => {
  app.build({ [binding]: { type: 'text', value: '{}' } })

  const result = await app.deploy({ args: override })

  expect(result.status).toBe(1)

  expect(result.stderr).toBe(
    `${binding} is reserved by Piston. Remove it from cloudflare.config.ts.`,
  )

  expect(app.calls()).toEqual([])
})
