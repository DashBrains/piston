import {
  type AnySQLiteColumn,
  customType,
  integer,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core'
import { expect, test } from 'vitest'
import { datetime } from '../../database/src/fields/index.js'
import { labPerTest } from './support/lab-per-test.js'

const lab = labPerTest()
const id = () => integer('id').primaryKey({ autoIncrement: true })
const before = sqliteTable('posts', { id: id(), body: text('body') })

/** Making a column required is a change that SQLite cannot make in place. */
const after = sqliteTable('posts', {
  id: id(),
  body: text('body').notNull().default("It's empty"),
})

test('a rebuild keeps rows, children and the IDs of deleted records', async () => {
  await lab().change([before])

  lab().write(
    `CREATE TABLE comments (id INTEGER PRIMARY KEY, post_id INTEGER NOT NULL REFERENCES posts (id));
    CREATE TABLE likes (post_id INTEGER REFERENCES posts (id) ON DELETE RESTRICT);
    INSERT INTO posts (body) VALUES ('One'), (NULL), ('Three');
    INSERT INTO comments (post_id) VALUES (1), (1), (2);
    INSERT INTO likes VALUES (1);
    DELETE FROM posts WHERE id = 3;`,
  )

  const sql = await lab().change([after])
  expect(sql).toMatch(/^PRAGMA defer_foreign_keys = true;/)

  // A null becomes the default, because the field is now required.
  expect(await lab().query('SELECT * FROM posts')).toEqual([
    { id: 1, body: 'One' },
    { id: 2, body: "It's empty" },
  ])

  expect(await lab().query('SELECT * FROM comments')).toHaveLength(3)
  expect(await lab().query('SELECT * FROM likes')).toHaveLength(1)

  expect(
    await lab().query('INSERT INTO posts DEFAULT VALUES RETURNING id'),
  ).toEqual([{ id: 4 }])
})

test('two tables that refer to each other can be removed with their rows', async () => {
  const authors = sqliteTable('authors', {
    id: id(),
    postId: integer('post_id').references((): AnySQLiteColumn => posts.id),
  })

  const posts = sqliteTable('posts', {
    id: id(),
    authorId: integer('author_id').references(() => authors.id),
  })

  const kept = sqliteTable('kept', {
    id: id(),
    postId: integer('post_id').references(() => posts.id, {
      onDelete: 'cascade',
    }),
  })

  await lab().change([authors, posts, kept])

  lab().write(
    `INSERT INTO authors DEFAULT VALUES; INSERT INTO posts (author_id) VALUES (1);
    UPDATE authors SET post_id = 1; INSERT INTO kept (post_id) VALUES (1);`,
  )

  await lab().change([sqliteTable('kept', { id: id() })])
  expect(await lab().query('SELECT * FROM kept')).toEqual([{ id: 1 }])
})

test('a rule that a change adds does not act on the rows of that change', async () => {
  const comments = (onDelete: 'no action' | 'cascade') =>
    sqliteTable('comments', {
      id: id(),
      postId: integer('post_id').references(() => before.id, { onDelete }),
    })

  await lab().change([before, comments('no action')])

  lab().write(
    'INSERT INTO posts DEFAULT VALUES; INSERT INTO comments (post_id) VALUES (1);',
  )

  await lab().change([after, comments('cascade')])

  expect(await lab().query('SELECT * FROM comments')).toEqual([
    { id: 1, post_id: 1 },
  ])
})

test('a table is removed together with the two that it refers to', async () => {
  const authors = sqliteTable('authors', { id: id() })

  const comments = sqliteTable('comments', {
    id: id(),
    authorId: integer('author_id').references(() => authors.id),
    postId: integer('post_id').references(() => before.id, {
      onDelete: 'cascade',
    }),
  })

  await lab().change([authors, before, comments])

  lab().write(
    `INSERT INTO authors DEFAULT VALUES; INSERT INTO posts DEFAULT VALUES;
    INSERT INTO comments (author_id, post_id) VALUES (1, 1);`,
  )

  await lab().change([])

  expect(await lab().query('SELECT name FROM sqlite_sequence')).toEqual([
    { name: 'd1_migrations' },
  ])
})

test('a table that another one still refers to is not removed', async () => {
  await lab().change([before])

  lab().write(
    `CREATE TABLE notes (post_id INTEGER REFERENCES posts (id) ON DELETE CASCADE);
    INSERT INTO posts DEFAULT VALUES; INSERT INTO notes VALUES (1);`,
  )

  await expect(lab().generate([])).rejects.toThrow(
    'posts: This change removes the table, and notes still refers to it.',
  )

  lab().write(
    `CREATE TABLE kept AS SELECT * FROM notes; DROP TABLE notes;
    ALTER TABLE kept RENAME TO notes;`,
  )

  await lab().change([])
  expect(await lab().query('SELECT * FROM notes')).toEqual([{ post_id: 1 }])
})

test.each([
  ['a reference with its action', 'cascade' as const, undefined],
  ['a reference with a default', 'no action' as const, 1],
])('%s can be added to a table with rows', async (_name, onDelete, value) => {
  const order = sqliteTable('order', { id: id() })
  const reference = integer('order_id').references(() => order.id, { onDelete })

  const items = sqliteTable('items', {
    id: id(),
    orderId: value === undefined ? reference : reference.default(value),
  })

  await lab().change([order, sqliteTable('items', { id: id() })])

  lab().write(
    'INSERT INTO "order" DEFAULT VALUES; INSERT INTO items DEFAULT VALUES;',
  )

  await lab().change([order, items])

  expect(
    await lab().query(
      `SELECT "table", on_delete FROM pragma_foreign_key_list('items')`,
    ),
  ).toEqual([{ table: 'order', on_delete: onDelete.toUpperCase() }])

  expect(await lab().query('SELECT order_id FROM items')).toEqual([
    { order_id: value ?? null },
  ])
})

test('an old migration that needs local rows is named', async () => {
  await lab().change([before])
  lab().write('CREATE TABLE notes (post_id INTEGER REFERENCES posts (id));')
  lab().write('INSERT INTO notes VALUES (1);')
  const files = lab().files()

  await expect(lab().generate([after])).rejects.toThrow(
    /^db\/migrate\/0003_change\.sql: .*FOREIGN KEY constraint failed.*\nThis migration fails on a blank database\./,
  )

  expect(lab().files()).toEqual(files)
  lab().edit('VALUES (1)', 'SELECT id FROM posts WHERE id = 1')
  await lab().change([after])
})

test('SQL that fails on a blank database is not written', async () => {
  await lab().change([before])
  lab().write('CREATE TABLE notes (id INTEGER);')
  const files = lab().files()

  await expect(
    lab().generate([before, sqliteTable('notes', { id: id() })]),
  ).rejects.toThrow('table `notes` already exists')

  expect(lab().files()).toEqual(files)
})

test('a new required field without a default is refused', async () => {
  await lab().change([before])
  lab().write("INSERT INTO posts (body) VALUES ('One')")

  const withTitle = (title = text('title')) =>
    sqliteTable('posts', { id: id(), body: text('body'), title })

  await expect(
    lab().generate([withTitle(text('title').notNull())]),
  ).rejects.toThrow(
    'posts.title: SQLite cannot add a required column without a default to an existing table. Give the field a default that is not a function, or add it as optional, fill it and then make it required.',
  )

  const fileColumn = customType({ dataType: () => 'text' })

  await expect(
    lab().generate([
      sqliteTable('posts', {
        id: id(),
        body: text('body'),
        pdf: fileColumn('pdf').notNull(),
      }),
    ]),
  ).rejects.toThrow(
    'posts.pdf: SQLite cannot add a required column without a default to an existing table. Add it as optional, fill it and then make it required.',
  )

  // The advice: add it as optional, fill it and then make it required.
  await lab().change([withTitle()])
  lab().write('UPDATE posts SET title = body')
  await lab().change([withTitle(text('title').notNull())])

  expect(await lab().query('SELECT title FROM posts')).toEqual([
    { title: 'One' },
  ])
})

test('a date default is stored as the number that a date field reads', async () => {
  await lab().change([before])
  lab().write('INSERT INTO posts DEFAULT VALUES')
  const seenAt = new Date('2026-01-02T03:04:05.678Z')

  await lab().change([
    sqliteTable('posts', {
      id: id(),
      body: text('body'),
      seenAt: datetime().default(seenAt).toColumn('seen_at'),
    }),
  ])

  expect(await lab().query('SELECT seen_at FROM posts')).toEqual([
    { seen_at: seenAt.getTime() },
  ])
})

test('a new table can refer to two rebuilt ones with ON DELETE', async () => {
  const users = (body = text('body')) =>
    sqliteTable('users', { id: id(), body })

  const likes = sqliteTable('likes', {
    postId: integer('post_id').references(() => before.id, {
      onDelete: 'cascade',
    }),
    userId: integer('user_id').references(() => users().id, {
      onDelete: 'cascade',
    }),
  })

  await lab().change([before, users()])
  await lab().query("INSERT INTO posts (body) VALUES ('One')")
  await lab().query("INSERT INTO users (body) VALUES ('Two')")
  await lab().change([after, users(text('body').notNull().default('')), likes])

  expect(await lab().query('SELECT body FROM posts')).toEqual([{ body: 'One' }])
  expect(await lab().query('SELECT body FROM users')).toEqual([{ body: 'Two' }])
})

test('a new unique field with one default for all records is refused', async () => {
  const code = text('code').notNull().default('n').unique()
  await lab().change([before])

  await expect(
    lab().generate([sqliteTable('posts', { id: id(), code })]),
  ).rejects.toThrow('posts.code: Every existing record would get the same')
})

test.each([
  ['view', 'CREATE VIEW counted AS SELECT id, count FROM posts;'],
  [
    'trigger on another table',
    'CREATE TRIGGER counted AFTER INSERT ON notes BEGIN UPDATE posts SET count = count + 1; END;',
  ],
])('a rebuild that breaks a %s is refused', async (_name, sql) => {
  const notes = sqliteTable('notes', { id: id() })
  const count = integer('count')

  await lab().change([
    sqliteTable('posts', { id: id(), body: text('body'), count }),
    notes,
  ])

  lab().write(sql)

  await expect(lab().generate([after, notes])).rejects.toThrow(
    /breaks a view or a trigger[^]*counted: no such column: count/,
  )

  const name = sql.startsWith('CREATE VIEW') ? 'VIEW' : 'TRIGGER'
  lab().write(`DROP ${name} counted;`)
  await lab().change([after, notes])
})

test('a table is rebuilt when another one refers to its unique column', async () => {
  const tags = (note = text('note')) =>
    sqliteTable('tags', { id: id(), name: text('name').unique(), note })

  const uses = sqliteTable('uses', {
    tag: text('tag').references(() => tags().name),
  })

  await lab().change([tags(), uses])

  lab().write(
    "INSERT INTO tags (name) VALUES ('a'); INSERT INTO uses VALUES ('a');",
  )

  await lab().change([tags(text('note').notNull().default('')), uses])
  expect(await lab().query('SELECT tag FROM uses')).toEqual([{ tag: 'a' }])
})
