import { spawn } from 'node:child_process'
import { once } from 'node:events'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { text } from 'node:stream/consumers'
import { pathToFileURL } from 'node:url'
import { createBuilder } from 'vite'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { piston } from '../src/vite/index.js'
import { fixtures, runPiston } from './support/models-fixture.js'

const binUrl = pathToFileURL(
  path.join(import.meta.dirname, '../bin/piston.js'),
).href

let root = ''

beforeEach(() => {
  root = mkdtempSync(path.join(fixtures, 'copy-object-migrations-'))
  const fixture = path.join(fixtures, 'objects')

  for (const entry of [
    'app',
    'config',
    'db',
    'package.json',
    'tsconfig.json',
  ]) {
    cpSync(path.join(fixture, entry), path.join(root, entry), {
      recursive: true,
    })
  }
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function generate(...args: string[]) {
  return runPiston(root, ['generate', 'migration', ...args])
}

function read(file: string): string {
  return readFileSync(path.join(root, file), 'utf8')
}

function write(file: string, content: string): void {
  const fullPath = path.join(root, file)
  mkdirSync(path.dirname(fullPath), { recursive: true })
  writeFileSync(fullPath, content)
}

function sqlFiles(directory: string): string[] {
  const fullPath = path.join(root, directory)

  if (!existsSync(fullPath)) return []

  return readdirSync(fullPath)
    .filter((file) => file.endsWith('.sql'))
    .sort()
}

async function generateWithTerminal(answers: readonly string[]) {
  const launcher = path.join(root, '.piston-tty.mjs')

  writeFileSync(
    launcher,
    [
      "Object.defineProperty(process.stdin, 'isTTY', { value: true })",
      "Object.defineProperty(process.stdout, 'isTTY', { value: true })",
      `await import(${JSON.stringify(binUrl)})`,
      '',
    ].join('\n'),
  )

  const child = spawn(process.execPath, [launcher, 'generate', 'migration'], {
    cwd: root,
    env: { ...process.env, NO_COLOR: '1' },
    timeout: 20_000,
  })

  let stdout = ''
  let prompts = 0

  child.stdout.setEncoding('utf8')

  child.stdout.on('data', (chunk: string) => {
    stdout += chunk

    const count = [...stdout.matchAll(/Type a number from 1 to \d+:/g)].length

    if (count <= prompts) return

    const next = answers[prompts]
    prompts = count

    if (next !== undefined) child.stdin.write(next)
  })

  const [stderr, [status]] = await Promise.all([
    text(child.stderr),
    once(child, 'close') as Promise<[number | null]>,
  ])

  return { stdout, stderr, status, prompts }
}

test('generates D1 and object migrations together, reports each file, and reports no changes once', async () => {
  rmSync(path.join(root, 'db'), { recursive: true })

  const first = await generate()
  expect(first.stderr).toBe('')
  expect(first.status).toBe(0)

  expect(first.stdout).toMatch(
    /^Wrote db\/migrate\/\d{14}_create_items\.sql\nWrote db\/objects\/store\/\d{14}_create_categories_and_products\.sql$/,
  )

  const [d1File] = sqlFiles('db/migrate')
  const [storeFile] = sqlFiles('db/objects/store')
  expect(read(`db/migrate/${d1File}`)).toContain('CREATE TABLE `items`')
  expect(read(`db/migrate/${d1File}`)).not.toContain('products')

  expect(read(`db/objects/store/${storeFile}`)).toContain(
    'CREATE TABLE `categories`',
  )

  expect(read(`db/objects/store/${storeFile}`)).toContain(
    'CREATE TABLE `products`',
  )

  expect(read(`db/objects/store/${storeFile}`)).not.toContain('items')
  expect(existsSync(path.join(root, 'db/schema.json'))).toBe(true)

  expect(existsSync(path.join(root, 'db/objects/store/schema.json'))).toBe(true)

  expect(existsSync(path.join(root, 'db/objects/counter'))).toBe(false)

  expect(await generate()).toEqual({
    status: 0,
    stdout: 'No schema changes.',
    stderr: '',
  })
})

test('moving a model from D1 into an object announces the dropped D1 table and creates it in the object', async () => {
  write(
    'app/objects/store.ts',
    read('app/objects/store.ts').replace(
      'static models = [Category, Product]',
      'static models = [Category, Product, Item]',
    ),
  )

  const result = await generate()
  expect(result.stderr).toBe('')
  expect(result.status).toBe(0)

  expect(result.stdout).toMatch(
    /^Wrote db\/migrate\/\d{14}_change_items\.sql\nIt deletes the table items with its data\.\nWrote db\/objects\/store\/\d{14}_create_items\.sql$/,
  )

  const d1Latest = sqlFiles('db/migrate').at(-1)
  const storeLatest = sqlFiles('db/objects/store').at(-1)
  expect(read(`db/migrate/${d1Latest}`)).toContain('DROP TABLE `items`;')

  expect(read(`db/objects/store/${storeLatest}`)).toContain(
    'CREATE TABLE `items`',
  )
})

test('generate model with --no-migration can be added to static models and migrated into the object', async () => {
  const generated = await runPiston(root, [
    'generate',
    'model',
    'Tag',
    'label:string:required',
    '--no-migration',
  ])

  expect(generated.status, generated.stderr).toBe(0)
  expect(sqlFiles('db/migrate')).toHaveLength(1)

  write(
    'app/objects/store.ts',
    read('app/objects/store.ts').replace(
      'static models = [Category, Product]',
      'static models = [Category, Product, Tag]',
    ),
  )

  const migrated = await generate()
  expect(migrated.stderr).toBe('')
  expect(migrated.status).toBe(0)

  expect(migrated.stdout).toMatch(
    /^Wrote db\/objects\/store\/\d{14}_create_tags\.sql$/,
  )

  expect(sqlFiles('db/migrate')).toHaveLength(1)
  expect(sqlFiles('db/objects/store')).toHaveLength(2)
})

test('--empty with --object picks the object folder and refuses misuse', async () => {
  expect(await generate('--object', 'Store')).toEqual({
    status: 1,
    stdout: '',
    stderr: '--object works only with --empty.',
  })

  expect(await generate('--empty', '--object', 'Store')).toEqual({
    status: 1,
    stdout: '',
    stderr: 'db/objects/store: Give the empty migration a name.',
  })

  expect(
    await generate('../outside', '--empty', '--object', 'Store'),
  ).toMatchObject({
    status: 1,
    stderr: expect.stringContaining('db/objects/store:'),
  })

  expect(await generate('note', '--empty', '--object', 'Missing')).toEqual({
    status: 1,
    stdout: '',
    stderr:
      'Missing: No Durable Object class named Missing exists in app/objects/.',
  })

  expect(await generate('note', '--empty', '--object', 'Counter')).toEqual({
    status: 1,
    stdout: '',
    stderr:
      'Counter: Add models to static models on Counter before creating a migration for it.',
  })

  const empty = await generate(
    'backfill_prices',
    '--empty',
    '--object',
    'Store',
  )

  expect(empty.stderr).toBe('')
  expect(empty.status).toBe(0)

  expect(empty.stdout).toMatch(
    /^Wrote db\/objects\/store\/\d{14}_backfill_prices\.sql$/,
  )

  const created = sqlFiles('db/objects/store').find((file) =>
    file.endsWith('_backfill_prices.sql'),
  )

  expect(read(`db/objects/store/${created}`)).toBe('')
})

test('refuses belongsTo from an object model to a D1 model and from a D1 model to an object model', async () => {
  const beforeD1 = sqlFiles('db/migrate')
  const beforeStore = sqlFiles('db/objects/store')

  write(
    'app/models/product.ts',
    `export class Product extends ApplicationModel.fields({
  name: string().required(),
  price: integer().default(0),
  category: belongsTo(() => Category).required(),
  item: belongsTo(() => Item),
}) {}
`,
  )

  const objectToD1 = await generate()
  expect(objectToD1.status).toBe(1)
  expect(objectToD1.stdout).toBe('')
  expect(objectToD1.stderr).toMatch(/Product.*Store.*Item.*D1/)
  expect(sqlFiles('db/migrate')).toEqual(beforeD1)
  expect(sqlFiles('db/objects/store')).toEqual(beforeStore)

  // Restore Product and add a D1 model that belongsTo Product.
  write(
    'app/models/product.ts',
    readFileSync(path.join(fixtures, 'objects/app/models/product.ts'), 'utf8'),
  )

  write(
    'app/models/review.ts',
    `export class Review extends ApplicationModel.fields({
  body: text().required(),
  product: belongsTo(() => Product).required(),
}) {}
`,
  )

  const d1ToObject = await generate()
  expect(d1ToObject.status).toBe(1)
  expect(d1ToObject.stdout).toBe('')
  expect(d1ToObject.stderr).toMatch(/Review.*D1.*Product.*Store/)
  expect(sqlFiles('db/migrate')).toEqual(beforeD1)
  expect(sqlFiles('db/objects/store')).toEqual(beforeStore)
})

test('stops when db/objects/ has a folder without a class', async () => {
  // Rename Store to Shop without renaming db/objects/store.
  rmSync(path.join(root, 'app/objects/store.ts'))

  write(
    'app/objects/shop.ts',
    readFileSync(
      path.join(fixtures, 'objects/app/objects/store.ts'),
      'utf8',
    ).replace('class Store', 'class Shop'),
  )

  // Also add a D1 change to verify nothing is written when the check fails.
  write(
    'app/models/item.ts',
    `export class Item extends ApplicationModel.fields({
  name: string().required(),
  note: text(),
}) {}
`,
  )

  const types = await runPiston(root, ['types'])
  expect(types.status).toBe(1)
  expect(types.stderr).toContain('db/objects/store: No Durable Object class')

  const result = await generate()
  expect(result.status).toBe(1)
  expect(result.stdout).toBe('')
  expect(result.stderr).toContain('db/objects/store')
  expect(result.stderr).toMatch(/rename.*folder/i)
  expect(result.stderr).toMatch(/delete.*folder/i)
  expect(sqlFiles('db/migrate')).toHaveLength(1)
  expect(existsSync(path.join(root, 'db/objects/shop'))).toBe(false)
})

test('removes the tables of a class that no longer lists models, and creates them when it does again', async () => {
  const store = read('app/objects/store.ts')
  const models = 'static models = [Category, Product]'
  write('app/objects/store.ts', store.replace(models, ''))

  const removed = await generate()
  expect(removed.status, removed.stderr).toBe(0)

  expect(removed.stdout).toMatch(
    /Wrote db\/objects\/store\/\d{14}_\w+\.sql\nIt deletes the table \w+ with its data\.\nIt deletes the table \w+ with its data\.$/,
  )

  const dropped = read(
    `db/objects/store/${sqlFiles('db/objects/store').at(-1)}`,
  )

  expect(dropped).toContain('DROP TABLE `categories`;')
  expect(dropped).toContain('DROP TABLE `products`;')
  expect(await generate()).toMatchObject({ stdout: 'No schema changes.' })

  write('app/objects/store.ts', store)
  expect((await generate()).status).toBe(0)

  expect(
    read(`db/objects/store/${sqlFiles('db/objects/store').at(-1)}`),
  ).toContain('CREATE TABLE `products`')
})

test('writes no files at all when one target fails', async () => {
  const beforeD1Schema = read('db/schema.json')
  const beforeStoreSchema = read('db/objects/store/schema.json')

  // Valid D1 change
  write(
    'app/models/item.ts',
    `export class Item extends ApplicationModel.fields({
  name: string().required(),
  note: text(),
}) {}
`,
  )

  // Invalid Store change (required column without default on existing table)
  write(
    'app/models/product.ts',
    read('app/models/product.ts').replace(
      'price: integer().default(0),',
      'price: integer().default(0),\n  sku: string().required(),',
    ),
  )

  const result = await generate()
  expect(result.status).toBe(1)
  expect(result.stdout).toBe('')
  expect(result.stderr).toContain('products.sku:')
  expect(sqlFiles('db/migrate')).toHaveLength(1)
  expect(sqlFiles('db/objects/store')).toHaveLength(1)
  expect(read('db/schema.json')).toBe(beforeD1Schema)
  expect(read('db/objects/store/schema.json')).toBe(beforeStoreSchema)
})

test('renaming a column or table inside an object refuses without a terminal and succeeds in a terminal', async () => {
  // Column rename: price -> cents
  write(
    'app/models/product.ts',
    read('app/models/product.ts').replace(
      'price: integer().default(0),',
      'cents: integer().default(0),',
    ),
  )

  expect(await generate()).toEqual({
    status: 1,
    stdout: '',
    stderr:
      'products: Run piston generate migration in a terminal to confirm whether a name changed in Store.',
  })

  expect(sqlFiles('db/objects/store')).toHaveLength(1)

  const renamedColumn = await generateWithTerminal(['1\n'])
  expect(renamedColumn.stderr).toBe('')
  expect(renamedColumn.status).toBe(0)
  expect(renamedColumn.prompts).toBe(1)

  expect(renamedColumn.stdout).toContain(
    'The models in Store no longer have the column products.price.',
  )

  expect(renamedColumn.stdout).toMatch(
    /Wrote db\/objects\/store\/\d{14}_change_products\.sql/,
  )

  const columnFile = sqlFiles('db/objects/store').at(-1)

  expect(read(`db/objects/store/${columnFile}`)).toContain(
    'ALTER TABLE `products` RENAME COLUMN `price` TO `cents`;',
  )

  // Table rename: products -> goods
  write(
    'app/models/product.ts',
    read('app/models/product.ts').replace(
      '}) {}',
      "}) {\n  static override readonly tableName = 'goods'\n}",
    ),
  )

  expect(await generate()).toEqual({
    status: 1,
    stdout: '',
    stderr:
      'db/objects/store/schema.json: Run piston generate migration in a terminal to confirm whether a name changed in Store.',
  })

  const renamedTable = await generateWithTerminal(['1\n'])
  expect(renamedTable.stderr).toBe('')
  expect(renamedTable.status).toBe(0)
  expect(renamedTable.prompts).toBe(1)
  expect(renamedTable.stdout).toContain('table products')

  const tableFile = sqlFiles('db/objects/store').at(-1)

  expect(read(`db/objects/store/${tableFile}`)).toContain(
    'ALTER TABLE `products` RENAME TO `goods`;',
  )

  expect(await generate()).toEqual({
    status: 0,
    stdout: 'No schema changes.',
    stderr: '',
  })
})

test('classes whose names have the same snake case form keep separate folders', async () => {
  for (const [file, name] of [
    ['a_b_c', 'ABC'],
    ['abc', 'Abc'],
  ]) {
    write(
      `app/objects/${file}.ts`,
      `export class ${name} extends ApplicationObject {\n  static models = [Category]\n}\n`,
    )
  }

  const generated = await generate()
  expect(generated.status, generated.stderr).toBe(0)

  for (const file of ['a_b_c', 'abc']) {
    expect(sqlFiles(`db/objects/${file}`)).toEqual([
      expect.stringMatching(/_create_categories\.sql$/),
    ])
  }

  expect(await generate()).toMatchObject({ stdout: 'No schema changes.' })
  const note = await generate('note', '--empty', '--object', 'ABC')
  expect(note.stdout).toMatch(/^Wrote db\/objects\/a_b_c\/\d{14}_note\.sql$/)
})

test('leaves object migrations without a statement out of the Worker', async () => {
  write('db/objects/store/20270101000000_blank.sql', '')

  write(
    'db/objects/store/20270101000001_notes.sql',
    '-- Backfill; later.\n/* It is not\nready. */\n;\n',
  )

  write(
    'db/objects/store/20270101000002_filled.sql',
    "-- Fill; now.\nUPDATE products SET name = '-- none';\n-- Done.\n",
  )

  expect((await runPiston(root, ['types'])).status).toBe(0)
  const objects = read('.piston/objects.ts')
  expect(objects).not.toContain('_blank.sql')
  expect(objects).not.toContain('_notes.sql')
  expect(objects).toContain('_filled.sql')
  expect(objects).toContain("UPDATE products SET name = '-- none'")
})

test('refuses an object migration that starts its own transaction', async () => {
  write(
    'db/objects/store/20270101000000_change.sql',
    "BEGIN TRANSACTION;\nUPDATE products SET name = 'a';\nCOMMIT;\n",
  )

  const result = await runPiston(root, ['types'])
  expect(result.status).toBe(1)

  expect(result.stderr).toContain(
    'db/objects/store/20270101000000_change.sql: Remove the text BEGIN TRANSACTION.',
  )
})

test('piston types and vite build write the same .piston/objects.ts, and apps without @pistonjs/database omit objectTables', async () => {
  expect((await runPiston(root, ['types'])).status).toBe(0)
  const fromTypes = read('.piston/objects.ts')

  expect(fromTypes).toContain(
    "import { objectTables } from '@pistonjs/database/objects'",
  )

  expect(fromTypes).toContain(
    'export const Counter = exportDurableObject(object0, { ...inside, tables: objectTables(object0, []) })',
  )

  expect(fromTypes).toContain(
    'export const Store = exportDurableObject(object1, { ...inside, tables: objectTables(object1, [',
  )

  expect(fromTypes).toContain(
    '20261231000000_create_categories_and_products.sql',
  )

  const builder = await createBuilder({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [piston()],
  })

  await builder.buildApp()
  expect(read('.piston/objects.ts')).toBe(fromTypes)

  // Application with @pistonjs/objects and without @pistonjs/database.
  const noDbRoot = mkdtempSync(path.join(fixtures, 'copy-objects-no-db-'))

  try {
    mkdirSync(path.join(noDbRoot, 'app/objects'), { recursive: true })
    mkdirSync(path.join(noDbRoot, 'config'), { recursive: true })

    writeFileSync(
      path.join(noDbRoot, 'package.json'),
      JSON.stringify({
        name: 'objects-only',
        private: true,
        type: 'module',
        dependencies: {
          '@pistonjs/core': 'workspace:*',
          '@pistonjs/objects': 'workspace:*',
        },
      }),
    )

    writeFileSync(
      path.join(noDbRoot, 'config/routes.ts'),
      'export default routes(() => {})\n',
    )

    writeFileSync(
      path.join(noDbRoot, 'app/objects/application_object.ts'),
      'export class ApplicationObject extends DurableObject {}\n',
    )

    writeFileSync(
      path.join(noDbRoot, 'app/objects/ping.ts'),
      "export class Ping extends ApplicationObject { pong() { return 'pong' } }\n",
    )

    const result = await runPiston(noDbRoot, ['types'])
    expect(result.status, result.stderr).toBe(0)

    const objectsTs = readFileSync(
      path.join(noDbRoot, '.piston/objects.ts'),
      'utf8',
    )

    expect(objectsTs).not.toContain('@pistonjs/database')

    expect(objectsTs).toContain(
      'export const Ping = exportDurableObject(object0, inside)',
    )
  } finally {
    rmSync(noDbRoot, { recursive: true, force: true })
  }
})
