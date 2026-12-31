import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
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

function migrate() {
  return runPiston(root, ['db', 'migrate'])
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
  writeFileSync(path.join(root, file), contents)
}

function read(file: string): string {
  return readFileSync(path.join(root, file), 'utf8')
}

function files(): string[] {
  return readdirSync(path.join(root, migrationFolder)).sort()
}

async function expectWrote(pattern: RegExp): Promise<void> {
  const { status, stdout, stderr } = await runPiston(root, [
    'generate',
    'migration',
  ])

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

// Five commands run beside a dev server, which takes long on a busy machine.
test(
  'migrations become visible to the running Worker and a rebuild keeps its rows',
  { timeout: 60_000 },
  async () => {
    await expectWrote(/create_posts\.sql/)

    write(
      `${migrationFolder}/${files()[0]?.slice(0, 14)}_seed.sql`,
      "INSERT INTO posts (id, title, body, created_at, updated_at) VALUES (1, 'Kept', 'Draft', 1, 1);",
    )

    await develop()
    expect(await request('/')).toEqual({ hasTable: false })
    expect(await migrate()).toMatchObject({ status: 0, stderr: '' })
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

    await expectWrote(/change_posts\.sql/)
    const change = files().find((file) => file.endsWith('_change_posts.sql'))

    expect(read(`${migrationFolder}/${change}`)).toContain(
      'PRAGMA defer_foreign_keys = true;',
    )

    expect(read(`${migrationFolder}/${change}`)).not.toContain(
      'PRAGMA foreign_keys',
    )

    expect(await migrate()).toMatchObject({
      status: 0,
      stdout: `Applied ${change}`,
      stderr: '',
    })

    expect(await request('/?id=1')).toMatchObject({
      title: 'Kept',
      category: 'General',
    })

    expect(await migrate()).toEqual({
      status: 0,
      stdout: 'No pending migrations.',
      stderr: '',
    })
  },
)

test('a failing file rolls back its own statements and keeps earlier migrations', async () => {
  await expectWrote(/create_posts\.sql/)
  const first = files()[0]
  const failing = '99990101000000_broken.sql'

  write(
    `${migrationFolder}/${failing}`,
    'CREATE TABLE unfinished (id INTEGER); INSERT INTO missing VALUES (1);',
  )

  const result = await migrate()
  expect(result).toMatchObject({ status: 1, stdout: `Applied ${first}` })
  expect(result.stderr).toContain(`db/migrate/${failing}`)
  expect(result.stderr).not.toContain('\n')

  await develop()
  expect(await request('/')).toEqual({ hasTable: true })
  expect(await request('/?table=unfinished')).toEqual({ hasTable: false })
  expect(await migrate()).toMatchObject({ status: 1, stdout: '' })
})
