import {
  cpSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { openDatabase } from '../src/database/open-database.js'
import { databaseWorkerConfig } from '../src/database/worker-config.js'
import {
  copyModelsFixture,
  fixtures,
  runPiston,
} from './support/models-fixture.js'

const modelPath = 'app/models/post.ts'
const model = readFileSync(path.join(fixtures, 'models', modelPath), 'utf8')

/** Making a column required is a change that SQLite cannot make in place. */
const rebuilding = model.replace('body: text()', "body: text().default('')")

let root = ''

beforeEach(() => {
  root = copyModelsFixture()
})

afterEach(() => {
  rmSync(root, { recursive: true })
})

function run(...args: string[]): string {
  const { status, stdout, stderr } = runPiston(root, args)

  if (status !== 0) throw new Error(stderr)

  return stdout
}

function write(file: string, contents: string): void {
  writeFileSync(path.join(root, file), contents)
}

/** Writes SQL after every migration that exists. */
function writeMigration(name: string, sql: string): void {
  const file = run('generate', 'migration', name, '--empty').slice(
    'Wrote '.length,
  )

  write(file, sql)
}

function lastMigration(): string {
  const folder = path.join(root, 'db/migrate')

  return readFileSync(
    path.join(folder, readdirSync(folder).sort().at(-1) ?? ''),
    'utf8',
  )
}

async function query(sql: string): Promise<unknown[]> {
  const { worker } = await databaseWorkerConfig(root)

  const { database, close } = await openDatabase({
    worker,
    folder: path.join(root, '.cloudflare/state/v3'),
  })

  try {
    const { results } = await database.prepare(sql).all()

    return results
  } finally {
    await close()
  }
}

test('a rebuild keeps rows, children and the IDs of deleted records', async () => {
  run('generate', 'migration')

  writeMigration(
    'comments',
    `CREATE TABLE comments (id INTEGER PRIMARY KEY, post_id INTEGER NOT NULL REFERENCES posts (id));
    INSERT INTO posts (title, body, created_at, updated_at) VALUES ('One', 'Text', 1, 1), ('Two', 'Text', 1, 1), ('Three', 'Text', 1, 1);
    INSERT INTO comments (post_id) VALUES (1), (1), (2);
    DELETE FROM posts WHERE id = 3;`,
  )

  run('db', 'migrate')
  write(modelPath, rebuilding)
  run('generate', 'migration')
  run('db', 'migrate')

  expect(await query('SELECT id, title, body FROM posts')).toEqual([
    { id: 1, title: 'One', body: 'Text' },
    { id: 2, title: 'Two', body: 'Text' },
  ])

  expect(await query('SELECT post_id FROM comments')).toHaveLength(3)
  expect(await query('PRAGMA foreign_key_check')).toEqual([])

  expect(
    await query(
      "INSERT INTO posts (title, created_at, updated_at) VALUES ('Four', 1, 1) RETURNING id, body",
    ),
  ).toEqual([{ id: 4, body: '' }])
})

test.each([
  ['index posts_title', 'CREATE INDEX posts_title ON posts (title);'],
  [
    'trigger posts_added',
    'CREATE TRIGGER posts_added AFTER INSERT ON posts BEGIN SELECT 1; END;',
  ],
  [
    'ON DELETE CASCADE',
    'CREATE TABLE notes (post_id INTEGER REFERENCES posts (id) ON DELETE CASCADE);',
  ],
])('a rebuild that would lose data because of %s is refused', (reason, sql) => {
  run('generate', 'migration')
  writeMigration('by_hand', sql)
  const snapshot = readFileSync(path.join(root, 'db/schema.json'), 'utf8')
  write(modelPath, rebuilding)

  expect(() => run('generate', 'migration')).toThrow(reason)
  expect(lastMigration()).toBe(sql)
  expect(readFileSync(path.join(root, 'db/schema.json'), 'utf8')).toBe(snapshot)
})

test('a change of column type is refused, because it could change values', () => {
  run('generate', 'migration')
  write(modelPath, model.replace('body: text()', 'body: integer()'))

  expect(() => run('generate', 'migration')).toThrow(
    'posts.body: Changing a column from text to integer can change its values.',
  )
})

test('a date default is stored as the number that a date field reads', async () => {
  run('generate', 'migration')

  writeMigration(
    'seed',
    "INSERT INTO posts (title, created_at, updated_at) VALUES ('One', 1, 1);",
  )

  write(
    modelPath,
    model.replace(
      '  body:',
      "  seenAt: datetime().default(new Date('2026-01-02T03:04:05.678Z')),\n  body:",
    ),
  )

  run('generate', 'migration')
  run('db', 'migrate')

  expect(await query('SELECT seen_at FROM posts')).toEqual([
    { seen_at: Date.parse('2026-01-02T03:04:05.678Z') },
  ])
})

test('an application with installed packages finds its models', () => {
  // The workspace links them, which hides a second copy of the package.
  for (const name of ['core', 'database']) {
    const target = path.join(root, 'node_modules/@pistonjs', name)
    mkdirSync(target, { recursive: true })

    for (const entry of ['package.json', 'dist']) {
      cpSync(
        path.join(import.meta.dirname, '../..', name, entry),
        path.join(target, entry),
        { recursive: true },
      )
    }
  }

  expect(run('generate', 'migration')).toMatch(/_create_posts\.sql$/)
  expect(run('generate', 'migration')).toBe('No schema changes.')
})
