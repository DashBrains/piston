import {
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { type ViteDevServer, createServer } from 'vite'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { piston } from '../src/vite/index.js'
import {
  copyModelsFixture,
  fixtures,
  runPiston,
} from './support/models-fixture.js'

const migrationFolder = 'db/migrate'
const modelPath = 'app/models/post.ts'
const model = readFileSync(path.join(fixtures, 'models', modelPath), 'utf8')

let root = ''
let server: ViteDevServer | undefined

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

function write(file: string, contents: string): void {
  const fullPath = path.join(root, file)
  mkdirSync(path.dirname(fullPath), { recursive: true })
  writeFileSync(fullPath, contents)
}

function read(file: string): string {
  return readFileSync(path.join(root, file), 'utf8')
}

function files(): string[] {
  return readdirSync(path.join(root, migrationFolder)).sort()
}

function expectWrote(pattern: RegExp, ...args: string[]): void {
  const { status, stdout, stderr } = generate(...args)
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

async function develop(): Promise<void> {
  const dev = await createServer({ ...settings(), server: { port: 0 } })
  server = dev
  await dev.listen()
}

test('a migration is generated from models, then changes, and then nothing', () => {
  write(
    'app/models/comment.ts',
    'export class Comment extends ApplicationModel.fields({ body: text() }) {}',
  )

  write(
    'app/services/connector.ts',
    `import { connect } from 'cloudflare:sockets'
    export class Connector { open() { return connect('example.test:80') } }`,
  )

  expectWrote(/Wrote db\/migrate\/\d{14}_create_comments_and_posts\.sql/)
  const initial = files()[0] ?? ''

  expect(read(`${migrationFolder}/${initial}`)).toContain(
    'CREATE TABLE `posts`',
  )

  write(modelPath, model.replace('  body:', '  summary: text(),\n  body:'))
  expectWrote(/Wrote db\/migrate\/\d{14}_change_posts\.sql/)
  const change = files()[1] ?? ''

  expect(read(`${migrationFolder}/${change}`)).toContain(
    'ALTER TABLE `posts` ADD `summary` text',
  )

  const snapshot = read('db/schema.json')

  expect(generate()).toEqual({
    status: 0,
    stdout: 'No schema changes.',
    stderr: '',
  })

  expect(files()).toEqual([initial, change])
  expect(read('db/schema.json')).toBe(snapshot)

  expect(JSON.parse(snapshot)).toMatchObject({
    id: '00000000-0000-0000-0000-000000000000',
    prevId: '00000000-0000-0000-0000-000000000000',
  })
})

test('an empty migration requires a safe name and has no SQL', () => {
  expect(generate('--empty')).toMatchObject({
    status: 1,
    stderr: 'db/migrate: Give the empty migration a name.',
  })

  expect(generate('../outside', '--empty')).toMatchObject({ status: 1 })

  expectWrote(
    /Wrote db\/migrate\/\d{14}_backfill_posts\.sql/,
    'backfill_posts',
    '--empty',
  )

  const [file] = files()
  expect(read(`${migrationFolder}/${file}`)).toBe('')

  expect(migrate()).toEqual({
    status: 0,
    stdout: `Applied ${file}`,
    stderr: '',
  })
})

test('a required column without a database default leaves schema and files intact', () => {
  expectWrote(/create_posts\.sql/)
  const initial = files()
  const snapshot = read('db/schema.json')

  write(
    modelPath,
    model.replace('  body:', '  category: string().required(),\n  body:'),
  )

  const result = generate()
  expect(result.status).toBe(1)

  expect(result.stderr).toBe(
    'posts.category: SQLite cannot add a required column without a default to an existing table. Give the field a default that is not a function, or add it as optional, fill it and then make it required.',
  )

  expect(files()).toEqual(initial)
  expect(read('db/schema.json')).toBe(snapshot)
})

test('an error in a model names its file and keeps its message', () => {
  write(modelPath, `${model}\nthrow new Error('Not ready')`)

  expect(generate()).toMatchObject({
    status: 1,
    stderr: 'app/models/post.ts: Not ready',
  })

  write(modelPath, model.replace('class Post', 'class Article'))

  expect(generate().stderr).toMatch(
    /^app\/models\/post\.ts must export a class named Post/,
  )

  write(modelPath, model.replace('string()', 'string('))
  expect(generate().stderr).toMatch(/PARSE_ERROR[^]*app\/models\/post\.ts:\d+/)
})

test('a migration for many new tables gets a short name', () => {
  for (const name of ['Author', 'Book', 'Shelf']) {
    write(
      `app/models/${name.toLowerCase()}.ts`,
      `export class ${name} extends ApplicationModel.fields({ name: string() }) {}`,
    )
  }

  expectWrote(/_create_4_tables\.sql$/)
})

test('a possible rename needs a terminal', () => {
  expectWrote(/create_posts\.sql/)
  write(modelPath, model.replace('  body:', '  content:'))

  expect(generate()).toEqual({
    status: 1,
    stdout: '',
    stderr:
      'posts: Run piston generate migration in a terminal to confirm whether a name changed.',
  })

  expect(files()).toHaveLength(1)
})

test('migrations become visible to the running Worker and a rebuild keeps its rows', async () => {
  expectWrote(/create_posts\.sql/)

  write(
    `${migrationFolder}/${files()[0]?.slice(0, 14)}_seed.sql`,
    "INSERT INTO posts (id, title, body, created_at, updated_at) VALUES (1, 'Kept', 'Draft', 1, 1);",
  )

  await develop()
  expect(await request('/')).toEqual({ hasTable: false })
  expect(migrate()).toMatchObject({ status: 0, stderr: '' })
  expect(await request('/')).toEqual({ hasTable: true })

  expect(await request('/?id=1')).toMatchObject({
    title: 'Kept',
    body: 'Draft',
  })

  write(
    modelPath,
    model
      .replace('  body:', "  category: string().default('General'),\n  body:")
      .replace(
        'title: string().required()',
        "title: string().default('Untitled')",
      ),
  )

  expectWrote(/change_posts\.sql/)
  const change = files().find((file) => file.endsWith('_change_posts.sql'))

  expect(read(`${migrationFolder}/${change}`)).toContain(
    'PRAGMA defer_foreign_keys = true;',
  )

  expect(read(`${migrationFolder}/${change}`)).not.toContain(
    'PRAGMA foreign_keys',
  )

  expect(migrate()).toMatchObject({
    status: 0,
    stdout: `Applied ${change}`,
    stderr: '',
  })

  expect(await request('/?id=1')).toMatchObject({
    title: 'Kept',
    category: 'General',
  })

  expect(migrate()).toEqual({
    status: 0,
    stdout: 'No pending migrations.',
    stderr: '',
  })
})

test('a failing file rolls back its own statements and keeps earlier migrations', async () => {
  expectWrote(/create_posts\.sql/)
  const first = files()[0]
  const failing = '99990101000000_broken.sql'

  write(
    `${migrationFolder}/${failing}`,
    'CREATE TABLE unfinished (id INTEGER); INSERT INTO missing VALUES (1);',
  )

  const result = migrate()
  expect(result).toMatchObject({ status: 1, stdout: `Applied ${first}` })
  expect(result.stderr).toContain(`db/migrate/${failing}`)
  expect(result.stderr).not.toContain('\n')

  await develop()
  expect(await request('/')).toEqual({ hasTable: true })
  expect(await request('/?table=unfinished')).toEqual({ hasTable: false })
  expect(migrate()).toMatchObject({ status: 1, stdout: '' })
})
