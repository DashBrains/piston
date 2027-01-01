import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import * as localDatabase from '../src/database/open-database.js'
import { applyMigrations } from '../src/migrations/apply.js'
import {
  type MigrationTarget,
  databaseTarget,
  objectTarget,
} from '../src/migrations/directory.js'
import { readMigrations } from '../src/migrations/read.js'
import { unsafeMigrations } from '../src/migrations/unsafe-migrations.js'

let root: string

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'piston-unsafe-migrations-'))
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

function write(
  name: string,
  queries: readonly string[],
  target: MigrationTarget = databaseTarget,
): string {
  const folder = path.join(root, target.directory)
  const file = `${name}.sql`
  mkdirSync(folder, { recursive: true })
  writeFileSync(path.join(folder, file), `${queries.join(';\n')};\n`)

  return file
}

test('names the file and old schema name for each drop and rename', async () => {
  const open = vi.spyOn(localDatabase, 'openBlankDatabases')

  const initial = write('0001_create', [
    'CREATE TABLE Posts (id INTEGER PRIMARY KEY, Body TEXT, Draft TEXT)',
    'CREATE TABLE Events (id INTEGER)',
    'CREATE TABLE Notes (id INTEGER)',
  ])

  const drop = write('0002_drop', [
    'ALTER TABLE posts DROP COLUMN draft',
    'DROP TABLE events',
  ])

  const rename = write('0003_rename', [
    'ALTER TABLE posts RENAME COLUMN body TO text',
    'ALTER TABLE notes RENAME TO memos',
  ])

  expect(await unsafeMigrations(root, databaseTarget, [initial])).toEqual([
    { migration: drop, table: 'Events' },
    { migration: drop, table: 'Posts', column: 'Draft' },
    { migration: rename, table: 'Notes' },
    { migration: rename, table: 'Posts', column: 'Body' },
  ])

  expect(open).toHaveBeenCalledTimes(1)
})

test('uses the resulting schema of each rebuild and compares names as SQLite does', async () => {
  const initial = write('0001_create', [
    'CREATE TABLE Posts (Id INTEGER PRIMARY KEY, Body TEXT, "É" TEXT)',
  ])

  write('0002_rebuild', [
    'CREATE TABLE next (id INTEGER PRIMARY KEY, body TEXT, "É" TEXT)',
    'INSERT INTO next SELECT * FROM Posts',
    'DROP TABLE Posts',
    'ALTER TABLE next RENAME TO posts',
  ])

  const rename = write('0003_rename', [
    'ALTER TABLE posts RENAME COLUMN "É" TO "é"',
  ])

  const rebuild = write('0004_rebuild', [
    'CREATE TABLE next (id INTEGER PRIMARY KEY, "é" TEXT)',
    'INSERT INTO next SELECT id, "é" FROM posts',
    'DROP TABLE posts',
    'ALTER TABLE next RENAME TO posts',
  ])

  expect(await unsafeMigrations(root, databaseTarget, [initial])).toEqual([
    { migration: rename, table: 'Posts', column: 'É' },
    { migration: rebuild, table: 'Posts', column: 'Body' },
  ])
})

test('skips removals of names created by pending migrations', async () => {
  const initial = write('0001_create', [
    'CREATE TABLE posts (id INTEGER, body TEXT)',
  ])

  const firstDrop = write('0002_change', [
    'ALTER TABLE posts DROP COLUMN body',
    'ALTER TABLE posts ADD COLUMN draft TEXT',
    'CREATE TABLE notes (id INTEGER)',
  ])

  write('0003_add', ['ALTER TABLE posts ADD COLUMN body TEXT'])

  write('0004_drop', [
    'ALTER TABLE posts DROP COLUMN body',
    'ALTER TABLE posts DROP COLUMN draft',
    'DROP TABLE notes',
  ])

  expect(await unsafeMigrations(root, databaseTarget, [initial])).toEqual([
    { migration: firstDrop, table: 'posts', column: 'body' },
  ])

  expect(await unsafeMigrations(root, databaseTarget, [])).toEqual([])
})

test('includes views, generated columns and virtual tables and leaves out SQLite shadow tables', async () => {
  const initial = write('0001_create', [
    'CREATE TABLE posts (id INTEGER, body TEXT, size INTEGER AS (length(body)) VIRTUAL, saved INTEGER AS (length(body)) STORED)',
    'CREATE VIEW post_summary AS SELECT id, body FROM posts',
    'CREATE VIRTUAL TABLE post_search USING fts5(body)',
    'CREATE VIRTUAL TABLE note_search USING fts5(body)',
  ])

  const change = write('0002_change', [
    'ALTER TABLE posts DROP COLUMN saved',
    'ALTER TABLE posts DROP COLUMN size',
    'DROP VIEW post_summary',
    'CREATE VIEW post_summary AS SELECT id FROM posts',
    'DROP TABLE post_search',
    'DROP TABLE note_search',
    'CREATE TABLE note_search (body TEXT)',
  ])

  const drop = write('0003_drop', ['DROP VIEW post_summary'])

  expect(await unsafeMigrations(root, databaseTarget, [initial])).toEqual([
    { migration: change, table: 'note_search', column: 'note_search' },
    { migration: change, table: 'note_search', column: 'rank' },
    { migration: change, table: 'post_search' },
    { migration: change, table: 'post_summary', column: 'body' },
    { migration: change, table: 'posts', column: 'size' },
    { migration: change, table: 'posts', column: 'saved' },
    { migration: drop, table: 'post_summary' },
  ])
})

test('reports a view that becomes unreadable when a table is dropped', async () => {
  const initial = write('0001_create', [
    'CREATE TABLE posts (id INTEGER)',
    'CREATE VIEW post_ids AS SELECT id FROM posts',
  ])

  const drop = write('0002_drop', ['DROP TABLE posts'])

  expect(await unsafeMigrations(root, databaseTarget, [initial])).toEqual([
    { migration: drop, table: 'post_ids' },
    { migration: drop, table: 'posts' },
  ])
})

test('reports when the same name now belongs to a view or a virtual table', async () => {
  const initial = write('0001_create', [
    'CREATE TABLE post_summary (body TEXT)',
    'CREATE TABLE post_search (body TEXT)',
    'CREATE VIRTUAL TABLE note_search USING fts5(body)',
  ])

  const change = write('0002_replace', [
    'DROP TABLE post_summary',
    "CREATE VIEW post_summary AS SELECT '' AS body",
    'DROP TABLE post_search',
    'CREATE VIRTUAL TABLE post_search USING fts5(body)',
    'DROP TABLE note_search',
    "CREATE VIEW note_search AS SELECT '' AS body",
  ])

  expect(await unsafeMigrations(root, databaseTarget, [initial])).toEqual([
    { migration: change, table: 'note_search' },
    { migration: change, table: 'post_search' },
    { migration: change, table: 'post_summary' },
  ])
})

test('records statementless D1 files and replays earlier ones when checking', async () => {
  const initial = write('0001_create', ['CREATE TABLE posts (id INTEGER)'])
  const comments = write('0002_comment', ['/* Pending SQL */'])
  const semicolons = write('0003_semicolons', [';;'])
  const drop = write('0004_drop', ['DROP TABLE posts'])

  const migrations = await readMigrations(root)

  expect(migrations.slice(1, 3)).toEqual([
    { name: comments, queries: [] },
    { name: semicolons, queries: [] },
  ])

  const {
    databases: [database],
    close,
  } = await localDatabase.openBlankDatabases()

  try {
    await applyMigrations(database, migrations)

    const { results } = await database
      .prepare('SELECT name FROM d1_migrations ORDER BY id')
      .all()

    expect(results).toEqual(
      [initial, comments, semicolons, drop].map((name) => ({ name })),
    )
  } finally {
    await close()
  }

  expect(
    await unsafeMigrations(root, databaseTarget, [initial, comments]),
  ).toEqual([{ migration: drop, table: 'posts' }])
})

test('ignores changes to the migration ledger', async () => {
  const initial = write('0001_create', ['CREATE TABLE posts (id INTEGER)'])

  write('0002_change_ledger', [
    'ALTER TABLE d1_migrations DROP COLUMN applied_at',
  ])

  expect(await unsafeMigrations(root, databaseTarget, [initial])).toEqual([])
})

test('replays applied files in application order before pending files that sort earlier', async () => {
  const initial = write('0003_create', ['CREATE TABLE posts (id INTEGER)'])
  const add = write('0002_add', ['ALTER TABLE posts ADD COLUMN body TEXT'])
  const drop = write('0001_drop', ['ALTER TABLE posts DROP COLUMN body'])
  const later = write('0004_rename', ['ALTER TABLE posts RENAME TO notes'])

  expect(await unsafeMigrations(root, databaseTarget, [initial, add])).toEqual([
    { migration: drop, table: 'posts', column: 'body' },
    { migration: later, table: 'posts' },
  ])
})

test('names a missing applied file when pending files need its schema', async () => {
  const open = vi.spyOn(localDatabase, 'openBlankDatabases')
  write('0002_drop', ['DROP TABLE posts'])

  await expect(
    unsafeMigrations(root, databaseTarget, ['0001_missing.sql']),
  ).rejects.toThrow(
    'db/migrate/0001_missing.sql: Restore this applied migration before checking pending migrations.',
  )

  expect(open).not.toHaveBeenCalled()
})

test('opens no database when every existing migration is applied', async () => {
  const open = vi.spyOn(localDatabase, 'openBlankDatabases')
  const initial = write('0002_create', ['CREATE TABLE posts (id INTEGER)'])

  expect(
    await unsafeMigrations(root, databaseTarget, ['0001_missing.sql', initial]),
  ).toEqual([])

  expect(open).not.toHaveBeenCalled()
})

test('checks the chosen object directory and uses the object migration reader', async () => {
  const store = objectTarget('Store', 'app/objects/store.ts')
  write('0001_invalid_d1', ['DROP TABLE missing'])

  const initial = write(
    '0001_create',
    ['CREATE TABLE products (id INTEGER)'],
    store,
  )

  write('0002_notes', ['-- A file with no statements'], store)
  const drop = write('0003_drop', ['DROP TABLE products'], store)

  expect(await unsafeMigrations(root, store, [initial])).toEqual([
    { migration: drop, table: 'products' },
  ])

  expect(await unsafeMigrations(root, store, [initial, drop])).toEqual([])
})

test('preserves the migration error and filename when SQL fails on blank D1', async () => {
  const initial = write('0001_create', ['CREATE TABLE posts (id INTEGER)'])
  write('0002_invalid', ['DROP TABLE missing'])

  await expect(
    unsafeMigrations(root, databaseTarget, [initial]),
  ).rejects.toThrow(
    'db/migrate/0002_invalid.sql: Error: D1_ERROR: no such table: missing',
  )
})
