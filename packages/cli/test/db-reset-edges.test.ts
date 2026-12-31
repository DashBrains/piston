import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { openDatabase } from '../src/database/open-database.js'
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

async function execBatch(statements: readonly string[]): Promise<void> {
  const { worker, binding } = await databaseWorkerConfig(root)

  const { database, close } = await openDatabase({
    worker,
    id: binding.id,
    folder: path.join(root, '.cloudflare/state/v3'),
  })

  try {
    await database.batch(statements.map((sql) => database.prepare(sql)))
  } finally {
    await close()
  }
}

test('db reset drops tables with multi-parent cascades, self-references, cycles and prefix lookalikes', async () => {
  await generateAndMigrate()

  await execBatch([
    // Two parents referenced by one child with ON DELETE CASCADE (all with rows).
    'CREATE TABLE a (id INTEGER PRIMARY KEY)',
    'CREATE TABLE b (id INTEGER PRIMARY KEY)',
    'CREATE TABLE c (id INTEGER PRIMARY KEY, a_id INTEGER NOT NULL REFERENCES a(id) ON DELETE CASCADE, b_id INTEGER NOT NULL REFERENCES b(id) ON DELETE CASCADE)',
    'INSERT INTO a VALUES (1)',
    'INSERT INTO b VALUES (1)',
    'INSERT INTO c VALUES (1, 1, 1)',

    // Self-referencing table with rows referencing each other and themselves.
    'CREATE TABLE categories (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES categories(id) ON DELETE CASCADE)',
    'PRAGMA defer_foreign_keys = true;',
    'INSERT INTO categories VALUES (1, 2), (2, 1), (3, 3)',

    // Two-table circular reference with rows.
    'CREATE TABLE cycle_a (id INTEGER PRIMARY KEY, b_id INTEGER NOT NULL REFERENCES cycle_b(id) ON DELETE CASCADE)',
    'CREATE TABLE cycle_b (id INTEGER PRIMARY KEY, a_id INTEGER NOT NULL REFERENCES cycle_a(id) ON DELETE CASCADE)',
    'INSERT INTO cycle_a VALUES (1, 1)',
    'INSERT INTO cycle_b VALUES (1, 1)',

    // Tables, a view and a trigger whose names resemble sqlite_ and _cf_.
    'CREATE TABLE sqliteX (id INTEGER PRIMARY KEY)',
    'CREATE TABLE acfX (id INTEGER PRIMARY KEY)',
    'CREATE TABLE xcf_items (id INTEGER PRIMARY KEY)',
    'INSERT INTO sqliteX VALUES (1)',
    'INSERT INTO acfX VALUES (1)',
    'INSERT INTO xcf_items VALUES (1)',
    'CREATE VIEW acfV AS SELECT id FROM acfX',
    'CREATE TRIGGER sqliteT AFTER INSERT ON sqliteX BEGIN SELECT 1; END',
  ])

  const result = await run('db', 'reset')

  expect(result).toEqual({
    status: 0,
    stdout: 'Reset database and applied 1 migration.',
    stderr: '',
  })

  const remaining = await queryAll<{ name: string }>(
    `SELECT name FROM sqlite_master
     WHERE type IN ('table', 'view', 'trigger')
       AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
       AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\'
     ORDER BY name`,
  )

  expect(remaining.map(({ name }) => name)).toEqual(['d1_migrations', 'posts'])
})

test('a failed db reset reports what the local database holds now', async () => {
  await generateAndMigrate()

  await execBatch([
    "INSERT INTO posts (id, title, body, created_at, updated_at) VALUES (1, 'Before reset', NULL, 1, 1)",
  ])

  write(
    'db/migrate/20990101000000_broken.sql',
    'CREATE TABLE broken (id INTEGER PRIMARY KEY; INVALID SQL',
  )

  const migrationFailure = await run('db', 'reset')

  expect(migrationFailure.status).toBe(1)
  expect(migrationFailure.stdout).toBe('')

  expect(migrationFailure.stderr).toContain(
    'db/migrate/20990101000000_broken.sql',
  )

  expect(migrationFailure.stderr).toContain(
    'The database was emptied and 1 of 2 migrations ran.',
  )

  expect(await queryAll('SELECT id FROM posts')).toEqual([])

  rmSync(path.join(root, 'db/migrate/20990101000000_broken.sql'))

  write(
    'db/seeds.ts',
    [
      "await Post.create({ title: 'Saved before seed error' })",
      "throw new Error('Seed failed during reset')",
    ].join('\n'),
  )

  const seedFailure = await run('db', 'reset')

  expect(seedFailure.status).toBe(1)
  expect(seedFailure.stdout).toBe('')
  expect(seedFailure.stderr).toContain('db/seeds.ts:2')
  expect(seedFailure.stderr).toContain('Seed failed during reset')

  expect(seedFailure.stderr).toContain(
    'The database was emptied and 1 migration ran, but db/seeds.ts did not finish.',
  )

  expect(await queryAll<{ title: string }>('SELECT title FROM posts')).toEqual([
    { title: 'Saved before seed error' },
  ])
})
