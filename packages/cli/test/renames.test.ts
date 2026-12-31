import {
  type AnySQLiteColumn,
  integer,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core'
import { expect, test } from 'vitest'
import { labPerTest } from './support/lab-per-test.js'

const lab = labPerTest()
const id = () => integer('id').primaryKey({ autoIncrement: true })
const authors = sqliteTable('authors', { id: id(), name: text('name') })

const posts = sqliteTable('posts', {
  id: id(),
  title: text('title').notNull().unique(),
  authorId: integer('author_id').references(() => authors.id),
})

const comments = sqliteTable('comments', {
  id: id(),
  postId: integer('post_id')
    .notNull()
    .references(() => posts.id),
})

const rows = `INSERT INTO authors (name) VALUES ('Ada'), ('Grace');
  INSERT INTO posts (title, author_id) VALUES ('One', 1), ('Two', 2), ('Three', 2);
  INSERT INTO comments (post_id) VALUES (1), (1), (2);
  DELETE FROM posts WHERE id = 3;`

test('a renamed column with a foreign key keeps its values', async () => {
  await lab().change([authors, posts, comments])
  lab().write(rows)

  const renamed = sqliteTable('posts', {
    id: id(),
    title: text('title').notNull().unique(),
    writerId: integer('writer_id').references(() => authors.id),
  })

  const sql = await lab().change([authors, renamed, comments], {
    'posts.author_id': 'writer_id',
  })

  expect(sql).toBe(
    'ALTER TABLE `posts` RENAME COLUMN `author_id` TO `writer_id`;',
  )

  expect(await lab().query('SELECT id, writer_id FROM posts')).toEqual([
    { id: 1, writer_id: 1 },
    { id: 2, writer_id: 2 },
  ])
})

test('a renamed table and column survive a rebuild in the same change', async () => {
  await lab().change([authors, posts, comments])
  lab().write(rows)

  const articles = sqliteTable('articles', {
    id: id(),
    headline: text('headline').notNull().unique(),
    writerId: integer('writer_id')
      .notNull()
      .references(() => authors.id, { onDelete: 'cascade' }),
  })

  const replies = sqliteTable('comments', {
    id: id(),
    articleId: integer('article_id')
      .notNull()
      .references(() => articles.id),
  })

  await lab().change([authors, articles, replies], {
    posts: 'articles',
    'articles.title': 'headline',
    'articles.author_id': 'writer_id',
    'comments.post_id': 'article_id',
  })

  expect(await lab().query('SELECT * FROM articles')).toEqual([
    { id: 1, headline: 'One', writer_id: 1 },
    { id: 2, headline: 'Two', writer_id: 2 },
  ])

  expect(await lab().query('SELECT article_id FROM comments')).toHaveLength(3)

  expect(
    await lab().query(
      "INSERT INTO articles (headline, writer_id) VALUES ('Four', 1) RETURNING id",
    ),
  ).toEqual([{ id: 4 }])

  expect(await lab().generate([authors, articles, replies])).toBe('')
})

test('a renamed table cannot get past the check for ON DELETE', async () => {
  await lab().change([posts, authors])

  lab().write(
    `CREATE TABLE notes (post_id INTEGER REFERENCES POSTS (id) ON DELETE CASCADE);
    INSERT INTO posts (title) VALUES ('One');
    INSERT INTO notes VALUES (1);`,
  )

  const articles = sqliteTable('articles', {
    id: id(),
    title: text('title').unique(),
    authorId: integer('author_id').references(() => authors.id),
  })

  await expect(
    lab().generate([articles, authors], { posts: 'articles' }),
  ).rejects.toThrow('notes refers to it with ON DELETE CASCADE')

  // The advice: remove the rule, change the table, and add the rule again.
  const remakeNotes = (reference: string) =>
    `CREATE TABLE kept AS SELECT * FROM notes; DROP TABLE notes;
    CREATE TABLE notes (post_id INTEGER ${reference});
    INSERT INTO notes SELECT * FROM kept; DROP TABLE kept;`

  lab().write(remakeNotes('REFERENCES posts (id)'))
  await lab().change([articles, authors], { posts: 'articles' })

  lab().write(remakeNotes('REFERENCES articles (id) ON DELETE CASCADE'))
  await lab().migrate()
  expect(await lab().query('SELECT * FROM notes')).toEqual([{ post_id: 1 }])
})

test('a change of type is refused when the table and the column have new names', async () => {
  const codes = sqliteTable('codes', { id: id(), code: text('code') })
  await lab().change([codes])
  lab().write("INSERT INTO codes (code) VALUES ('007')")
  const files = lab().files()
  const numbers = sqliteTable('numbers', { id: id(), value: integer('value') })
  const renames = { codes: 'numbers', 'numbers.code': 'value' }

  await expect(lab().generate([numbers], renames)).rejects.toThrow(
    'numbers.value: Changing a column from text to integer can change its values.',
  )

  expect(lab().files()).toEqual(files)

  // The advice: keep the old field, fill the new one, then remove the old one.
  const both = sqliteTable('numbers', {
    id: id(),
    code: text('code'),
    value: integer('value'),
  })

  await lab().change([both], renames)
  lab().write('UPDATE numbers SET value = CAST(code AS INTEGER)')
  await lab().change([numbers])

  expect(await lab().query('SELECT * FROM numbers')).toEqual([
    { id: 1, value: 7 },
  ])
})

test('one change can remove a field, add another and rebuild the table', async () => {
  await lab().change([
    sqliteTable('posts', { id: id(), title: text('title'), old: text('old') }),
  ])

  lab().write("INSERT INTO posts (title, old) VALUES ('One', 'x')")

  await lab().change([
    sqliteTable('posts', {
      id: id(),
      title: text('title').notNull(),
      extra: text('extra').notNull().default('new'),
    }),
  ])

  expect(await lab().query('SELECT * FROM posts')).toEqual([
    { id: 1, title: 'One', extra: 'new' },
  ])
})

test('names that hold $& or an SQL keyword, and a change of case, work', async () => {
  const table = (name: string, field: string, required: boolean) =>
    sqliteTable(name, {
      id: id(),
      field: required ? text(field).notNull() : text(field),
    })

  await lab().change([table('posts', 'body', false)])
  lab().write("INSERT INTO posts (body) VALUES ('kept')")

  await lab().change([table("$&'s", '$&', true)], {
    posts: "$&'s",
    "$&'s.body": '$&',
  })

  await lab().change([table('order', 'select', false)], {
    "$&'s": 'order',
    'order.$&': 'select',
  })

  await lab().change([table('Order', 'select', false)], { order: 'Order' })

  expect(await lab().query('SELECT "select" FROM "Order"')).toEqual([
    { select: 'kept' },
  ])
})

test('a table that refers to itself keeps its rows', async () => {
  const nodes = (name: string, required: boolean) => {
    const table = sqliteTable(name, {
      id: id(),
      label: required ? text('label').notNull() : text('label'),
      parentId: integer('parent_id').references(
        (): AnySQLiteColumn => table.id,
        { onDelete: 'cascade' },
      ),
    })

    return table
  }

  await lab().change([nodes('nodes', false)])

  lab().write(
    "INSERT INTO nodes (label, parent_id) VALUES ('a', NULL), ('b', 1), ('c', 2)",
  )

  await lab().change([nodes('branches', true)], { nodes: 'branches' })

  expect(await lab().query('SELECT parent_id FROM branches')).toEqual([
    { parent_id: null },
    { parent_id: 1 },
    { parent_id: 2 },
  ])
})
