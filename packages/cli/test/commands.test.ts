import {
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import {
  copyModelsFixture,
  fixtures,
  runPiston,
} from './support/models-fixture.js'

const migrationFolder = 'db/migrate'
const modelPath = 'app/models/post.ts'
const model = readFileSync(path.join(fixtures, 'models', modelPath), 'utf8')

let root = ''

beforeEach(() => {
  root = copyModelsFixture()
})

afterEach(() => {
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

async function expectWrote(pattern: RegExp, ...args: string[]): Promise<void> {
  const { status, stdout, stderr } = await generate(...args)
  expect(stderr).toBe('')
  expect(status).toBe(0)
  expect(stdout).toMatch(pattern)
}

test('a migration is generated from models, then changes, and then nothing', async () => {
  write(
    'app/models/comment.ts',
    'export class Comment extends ApplicationModel.fields({ body: text() }) {}',
  )

  write(
    'app/services/connector.ts',
    `import { connect } from 'cloudflare:sockets'
    export class Connector { open() { return connect('example.test:80') } }`,
  )

  await expectWrote(/Wrote db\/migrate\/\d{14}_create_comments_and_posts\.sql/)
  const initial = files()[0] ?? ''

  expect(read(`${migrationFolder}/${initial}`)).toContain(
    'CREATE TABLE `posts`',
  )

  write(modelPath, model.replace('  body:', '  summary: text(),\n  body:'))
  await expectWrote(/Wrote db\/migrate\/\d{14}_change_posts\.sql/)
  const change = files()[1] ?? ''

  expect(read(`${migrationFolder}/${change}`)).toContain(
    'ALTER TABLE `posts` ADD `summary` text',
  )

  const snapshot = read('db/schema.json')

  expect(await generate()).toEqual({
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

test('a deleted field is named, in a file that runs after all others', async () => {
  await expectWrote(/create_posts\.sql/)
  write(`${migrationFolder}/20990101000000_later.sql`, 'SELECT 1;')
  write(modelPath, model.replace(/^ {2}body:.*\n/m, ''))

  expect(await generate()).toEqual({
    status: 0,
    stdout:
      'Wrote db/migrate/20990101000001_change_posts.sql\nIt deletes the column posts.body with its data.',
    stderr: '',
  })
})

test('an empty migration requires a safe name and has no SQL', async () => {
  expect(await generate('--empty')).toMatchObject({
    status: 1,
    stderr: 'db/migrate: Give the empty migration a name.',
  })

  expect(await generate('../outside', '--empty')).toMatchObject({ status: 1 })

  await expectWrote(
    /Wrote db\/migrate\/\d{14}_backfill_posts\.sql/,
    'backfill_posts',
    '--empty',
  )

  const [file] = files()
  expect(read(`${migrationFolder}/${file}`)).toBe('')

  expect(await migrate()).toEqual({
    status: 0,
    stdout: `Applied ${file}`,
    stderr: '',
  })
})

test('a required column without a database default leaves schema and files intact', async () => {
  await expectWrote(/create_posts\.sql/)
  const initial = files()
  const snapshot = read('db/schema.json')

  write(
    modelPath,
    model.replace('  body:', '  category: string().required(),\n  body:'),
  )

  const result = await generate()
  expect(result.status).toBe(1)

  expect(result.stderr).toBe(
    'posts.category: SQLite cannot add a required column without a default to an existing table. Give the field a default that is not a function, or add it as optional, fill it and then make it required.',
  )

  expect(files()).toEqual(initial)
  expect(read('db/schema.json')).toBe(snapshot)
})

test('an error in a model names its file and keeps its message', async () => {
  write(modelPath, `${model}\nthrow new Error('Not ready')`)

  expect(await generate()).toMatchObject({
    status: 1,
    stderr: 'app/models/post.ts: Not ready',
  })

  write(modelPath, model.replace('class Post', 'class Article'))

  expect((await generate()).stderr).toMatch(
    /^app\/models\/post\.ts must export a class named Post/,
  )

  write(modelPath, model.replace('string()', 'string('))

  expect((await generate()).stderr).toMatch(
    /PARSE_ERROR[^]*app\/models\/post\.ts:\d+/,
  )
})

test('piston types writes the declarations of a fresh checkout', async () => {
  rmSync(path.join(root, '.piston'), { recursive: true, force: true })

  expect(await runPiston(root, ['types'])).toMatchObject({ status: 0 })

  expect(readFileSync(path.join(root, '.piston/names.ts'), 'utf8')).toContain(
    'export import Post =',
  )
})

test('a migration for many new tables gets a short name', async () => {
  for (const name of ['Author', 'Book', 'Shelf']) {
    write(
      `app/models/${name.toLowerCase()}.ts`,
      `export class ${name} extends ApplicationModel.fields({ name: string() }) {}`,
    )
  }

  await expectWrote(/_create_4_tables\.sql$/)
})

test('a possible rename needs a terminal', async () => {
  await expectWrote(/create_posts\.sql/)
  write(modelPath, model.replace('  body:', '  content:'))

  expect(await generate()).toEqual({
    status: 1,
    stdout: '',
    stderr:
      'posts: Run piston generate migration in a terminal to confirm whether a name changed.',
  })

  expect(files()).toHaveLength(1)
})

test('generate migration carries over resolve settings from vite.config.ts without starting plugins', async () => {
  write(
    'lib/fields.ts',
    "import { text } from '@pistonjs/database'\nexport const summaryField = () => text()\n",
  )

  write(
    'vite.config.ts',
    [
      'export default {',
      '  resolve: {',
      `    alias: { '@lib': ${JSON.stringify(path.join(root, 'lib'))} },`,
      '  },',
      '  plugins: [{',
      "    name: 'must-not-start',",
      '    config() {',
      "      throw new Error('Vite plugins must not run during generate migration')",
      '    },',
      '  }],',
      '}',
      '',
    ].join('\n'),
  )

  write(
    modelPath,
    `import { summaryField } from '@lib/fields'\n${model.replace(
      '  body:',
      '  summary: summaryField(),\n  body:',
    )}`,
  )

  await expectWrote(/create_posts\.sql$/)
  const [file] = files()
  expect(read(`${migrationFolder}/${file}`)).toContain('`summary` text')
})

test('commands stop outside an application and write nothing', async () => {
  const folder = path.join(root, 'app')
  const before = readdirSync(folder, { recursive: true })

  for (const command of [
    ['generate', 'error', 'Foo'],
    ['generate', 'form', 'Foo', 'title'],
    ['generate', 'controller', 'Foo', 'index'],
    ['dev'],
  ]) {
    expect(await runPiston(folder, command)).toEqual({
      status: 1,
      stdout: '',
      stderr:
        'Run this command from the application root, where package.json lists @pistonjs/core in dependencies.',
    })
  }

  expect(readdirSync(folder, { recursive: true })).toEqual(before)
})
