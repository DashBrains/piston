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
import { afterEach, expect, test, vi } from 'vitest'
import { modelsWithoutMigration } from '../src/migrations/unwritten-changes.js'
import {
  copyModelsFixture,
  fixtures,
  runPiston,
} from './support/models-fixture.js'

const roots: string[] = []

afterEach(() => {
  vi.restoreAllMocks()

  while (roots.length > 0) {
    const root = roots.pop()

    if (root !== undefined) rmSync(root, { recursive: true, force: true })
  }
})

function copyModels(): string {
  const root = copyModelsFixture()
  roots.push(root)

  return root
}

function copyObjects(): string {
  const root = mkdtempSync(path.join(fixtures, 'copy-unwritten-objects-'))
  roots.push(root)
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

  return root
}

function write(root: string, file: string, content: string): void {
  const fullPath = path.join(root, file)
  mkdirSync(path.dirname(fullPath), { recursive: true })
  writeFileSync(fullPath, content)
}

function read(root: string, file: string): string {
  return readFileSync(path.join(root, file), 'utf8')
}

function snapshotTree(root: string): Record<string, string> {
  const entries = readdirSync(root, { recursive: true, withFileTypes: true })

  return Object.fromEntries(
    entries
      .filter((entry) => entry.isFile())
      .map((entry): readonly [string, string] => {
        const relative = path.posix.join(
          entry.parentPath
            .slice(root.length)
            .split(path.sep)
            .filter(Boolean)
            .join('/'),
          entry.name,
        )

        return [relative, readFileSync(path.join(root, relative), 'utf8')]
      })
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  )
}

async function checkSilently(root: string): Promise<string[]> {
  const before = snapshotTree(root)
  const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true)

  const result = await modelsWithoutMigration(root)

  expect(stdout).not.toHaveBeenCalled()
  expect(stderr).not.toHaveBeenCalled()
  expect(snapshotTree(root)).toEqual(before)

  return result
}

function generate(root: string) {
  return runPiston(root, ['generate', 'migration'])
}

async function expectClean(root: string): Promise<void> {
  expect(await checkSilently(root)).toEqual([])

  expect(await generate(root)).toEqual({
    status: 0,
    stdout: 'No schema changes.',
    stderr: '',
  })
}

test('reports nothing to do when snapshots match models, even when fields are reordered', async () => {
  const root = copyObjects()

  expect(await checkSilently(root)).toEqual([])
  expect(existsSync(path.join(root, '.piston'))).toBe(false)
  await expectClean(root)

  write(
    root,
    'app/models/product.ts',
    `export class Product extends ApplicationModel.fields({
  price: integer().default(0),
  category: belongsTo(() => Category).required(),
  name: string().required(),
}) {}
`,
  )

  await expectClean(root)
})

test('reports new tables before migrations exist and after adding models', async () => {
  const root = copyModels()

  expect(await checkSilently(root)).toEqual(['posts'])
  expect(existsSync(path.join(root, 'db'))).toBe(false)

  const first = await generate(root)
  expect(first.status, first.stderr).toBe(0)
  expect(first.stdout).toMatch(/^Wrote db\/migrate\/\d{14}_create_posts\.sql$/)
  await expectClean(root)

  write(
    root,
    'app/models/comment.ts',
    `export class Comment extends ApplicationModel.fields({
  body: text().required(),
}) {}
`,
  )

  write(
    root,
    'app/models/article.ts',
    `export class Article extends ApplicationModel.fields({
  title: string().required(),
}) {}
`,
  )

  expect(await checkSilently(root)).toEqual(['articles', 'comments'])

  const second = await generate(root)
  expect(second.status, second.stderr).toBe(0)
  expect(second.stdout).toContain('create_articles_and_comments.sql')
  await expectClean(root)
})

test('reports a changed column and agrees after migration or when generate refuses it', async () => {
  const root = copyModels()
  expect((await generate(root)).status).toBe(0)

  write(
    root,
    'app/models/post.ts',
    read(root, 'app/models/post.ts').replace(
      'body: text(),',
      "body: text().default(''),\n  summary: string(),",
    ),
  )

  expect(await checkSilently(root)).toEqual(['posts'])
  const migrated = await generate(root)
  expect(migrated.status, migrated.stderr).toBe(0)
  expect(migrated.stdout).toContain('change_posts.sql')
  await expectClean(root)

  // Changing a column type is refused by generate migration, not treated as clean.
  write(
    root,
    'app/models/post.ts',
    read(root, 'app/models/post.ts').replace(
      'title: string().required(),',
      'title: integer().required(),',
    ),
  )

  expect(await checkSilently(root)).toEqual(['posts'])
  const refused = await generate(root)
  expect(refused.status).toBe(1)
  expect(refused.stderr).toContain('posts.title:')
})

test('reports a removed column with a new one without asking a question', async () => {
  const root = copyModels()
  expect((await generate(root)).status).toBe(0)

  write(
    root,
    'app/models/post.ts',
    read(root, 'app/models/post.ts').replace(
      'title: string().required(),',
      'headline: string().required(),',
    ),
  )

  expect(await checkSilently(root)).toEqual(['posts'])

  expect(await generate(root)).toEqual({
    status: 1,
    stdout: '',
    stderr:
      'posts: Run piston generate migration in a terminal to confirm whether a name changed.',
  })
})

test('reports a removed model, including the last model in D1', async () => {
  const root = copyModels()
  expect((await generate(root)).status).toBe(0)

  rmSync(path.join(root, 'app/models/post.ts'))
  expect(await checkSilently(root)).toEqual(['posts'])

  const removed = await generate(root)
  expect(removed.status, removed.stderr).toBe(0)
  expect(removed.stdout).toContain('It deletes the table posts with its data.')
  await expectClean(root)
})

test('reports object classes sorted after the main database, including removing the last model', async () => {
  const root = copyObjects()

  rmSync(path.join(root, 'db'), { recursive: true })

  expect(await checkSilently(root)).toEqual([
    'items',
    'Store: categories',
    'Store: products',
  ])

  expect((await generate(root)).status).toBe(0)
  await expectClean(root)

  write(
    root,
    'app/models/tag.ts',
    `export class Tag extends ApplicationModel.fields({
  label: string().required(),
}) {}
`,
  )

  write(
    root,
    'app/objects/cart.ts',
    `export class Cart extends ApplicationObject {
  static models = [Tag]
}
`,
  )

  write(
    root,
    'app/models/item.ts',
    `export class Item extends ApplicationModel.fields({
  name: string().required(),
  note: text(),
}) {}
`,
  )

  write(
    root,
    'app/models/product.ts',
    read(root, 'app/models/product.ts').replace(
      'price: integer().default(0),',
      'cents: integer().default(0),',
    ),
  )

  expect(await checkSilently(root)).toEqual([
    'items',
    'Cart: tags',
    'Store: products',
  ])

  // Restore Product so generate migration can run without a terminal prompt.
  write(
    root,
    'app/models/product.ts',
    readFileSync(
      path.join(fixtures, 'objects/app/models/product.ts'),
      'utf8',
    ).replace(
      'price: integer().default(0),',
      'price: integer().default(0),\n  sku: string(),',
    ),
  )

  expect(await checkSilently(root)).toEqual([
    'items',
    'Cart: tags',
    'Store: products',
  ])

  expect((await generate(root)).status).toBe(0)
  await expectClean(root)

  // Removing the last models of Store still sees its tables to drop.
  rmSync(path.join(root, 'app/models/category.ts'))
  rmSync(path.join(root, 'app/models/product.ts'))

  write(
    root,
    'app/objects/store.ts',
    'export class Store extends ApplicationObject {}\n',
  )

  expect(await checkSilently(root)).toEqual([
    'Store: categories',
    'Store: products',
  ])

  expect((await generate(root)).status).toBe(0)
  await expectClean(root)
})

test('works without @pistonjs/database, without models and without migrations', async () => {
  const coreRoot = mkdtempSync(path.join(fixtures, 'copy-unwritten-core-'))
  roots.push(coreRoot)

  write(
    coreRoot,
    'package.json',
    JSON.stringify({
      name: 'core-only',
      private: true,
      type: 'module',
      dependencies: { '@pistonjs/core': 'workspace:*' },
    }),
  )

  write(coreRoot, 'config/routes.ts', 'export default routes(() => {})\n')

  expect(await checkSilently(coreRoot)).toEqual([])

  const emptyDbRoot = copyModels()
  rmSync(path.join(emptyDbRoot, 'app/models/post.ts'))
  await expectClean(emptyDbRoot)
})
