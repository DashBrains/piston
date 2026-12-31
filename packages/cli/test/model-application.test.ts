import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { type PreviewServer, createBuilder, preview } from 'vite'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { piston } from '../src/vite/index.js'
import {
  copyCoreApplication,
  copyLibrary,
  copyModelsFixture,
  runPiston,
} from './support/models-fixture.js'

let root = ''
let server: PreviewServer | undefined

beforeEach(() => {
  root = copyModelsFixture()
})

afterEach(async () => {
  await server?.close()
  server = undefined
  rmSync(root, { recursive: true })
})

function run(...args: string[]) {
  return runPiston(root, args)
}

function generate(...args: string[]) {
  return run('generate', 'migration', ...args)
}

function migrate() {
  return run('db', 'migrate')
}

function settings() {
  return {
    root,
    configFile: false as const,
    logLevel: 'silent' as const,
    plugins: [piston()],
  }
}

function read(file: string): string {
  return readFileSync(path.join(root, file), 'utf8')
}

async function expectWrote(pattern: RegExp, ...args: string[]): Promise<void> {
  const { status, stdout, stderr } = await generate(...args)
  expect(stderr).toBe('')
  expect(status).toBe(0)
  expect(stdout).toMatch(pattern)
}

async function request(query: string): Promise<unknown> {
  const url = server?.resolvedUrls?.local[0]

  if (!url) throw new Error('The server is not listening.')

  const response = await fetch(new URL(query, url))

  if (!response.ok) throw new Error(`The app answered ${response.status}.`)

  return response.json()
}

test.each([false, true])(
  'production preview shares the migrated database with custom config %s',
  async (configured) => {
    if (configured) {
      writeFileSync(
        path.join(root, 'cloudflare.config.ts'),
        `export default {
      worker: { name: 'custom-worker', compatibilityDate: '2026-12-16',
        env: { DB: { type: 'd1', id: '4df738b8-84a7-42ad-85cc-1fe3eeb910f8' } } }
    }`,
      )
    }

    await expectWrote(/create_posts\.sql/)
    expect(await migrate()).toMatchObject({ status: 0, stderr: '' })
    const builder = await createBuilder(settings())
    await builder.buildApp()

    const output = read(
      '.cloudflare/output/v1/workers/default/worker.config.json',
    )

    const config = JSON.parse(output) as { env: { DB: unknown } }

    expect(config.env.DB).toEqual(
      configured
        ? { type: 'd1', id: '4df738b8-84a7-42ad-85cc-1fe3eeb910f8' }
        : { type: 'd1' },
    )

    server = await preview({ ...settings(), preview: { port: 0 } })

    expect(await request('/?title=Hello')).toMatchObject({
      id: 1,
      title: 'Hello',
      body: null,
    })

    expect(await request('/?id=1')).toMatchObject({ title: 'Hello' })
  },
)

test('a production build loads models that refer to each other', async () => {
  copyLibrary(root)

  writeFileSync(
    path.join(root, 'app/controllers/posts_controller.ts'),
    `export class PostsController extends Controller {
      async index() {
        const author = await Author.create({ name: 'Ada' })
        const book = await Book.create({ title: 'First', authorId: author.id })
        await author.update({ bestBookId: book.id })
        const refused = await author.destroy().catch((error) => error.name)
        const invalid = await Book.create({ title: 'Second', authorId: 99 }).catch((error) => error)
        const [found] = await Author.include('books', 'bestBook')

        return { found, refused, message: invalid.message, errors: invalid.errors }
      }
    }`,
  )

  await expectWrote(/create_authors_and_books_and_posts\.sql/)
  expect(await migrate()).toMatchObject({ status: 0, stderr: '' })
  const builder = await createBuilder(settings())
  await builder.buildApp()
  server = await preview({ ...settings(), preview: { port: 0 } })

  expect(await request('/')).toMatchObject({
    found: {
      name: 'Ada',
      bestBook: { title: 'First' },
      books: [{ title: 'First', authorId: 1 }],
    },
    refused: 'RecordHasChildren',
    message: 'Book is invalid. authorId: Does not exist.',
    errors: { authorId: ['Does not exist'] },
  })
})

test('an application without database gets neither the command nor its global names', async () => {
  copyCoreApplication(root)

  expect(await migrate()).toMatchObject({
    status: 1,
    stderr:
      'Run this command from the application root, where package.json lists @pistonjs/database in dependencies.',
  })

  expect(await run('--help')).toMatchObject({
    status: 0,
    stdout: expect.stringContaining('Usage:'),
  })

  expect(await run('db', 'other')).toMatchObject({
    status: 2,
    stderr: expect.stringContaining('Usage:'),
  })

  const builder = await createBuilder(settings())
  await builder.buildApp()
  const names = read('.piston/names.ts')
  expect(names).not.toContain('@pistonjs/database')
  expect(names).not.toContain('DB: D1Database')

  expect(
    read('.cloudflare/output/v1/workers/default/worker.config.json'),
  ).not.toContain('"DB"')
})
