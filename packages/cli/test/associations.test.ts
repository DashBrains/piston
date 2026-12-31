import {
  type AnySQLiteColumn,
  index,
  integer,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core'
import { expect, test } from 'vitest'
import { labPerTest } from './support/lab-per-test.js'

const lab = labPerTest()
const id = () => integer('id').primaryKey({ autoIncrement: true })

/** A post has a best comment, and a comment has a post and a parent. */
function tables({ postText = text('body'), commentText = text('body') } = {}) {
  const posts = sqliteTable(
    'posts',
    {
      id: id(),
      bestId: integer('best_id').references((): AnySQLiteColumn => comments.id),
      body: postText,
    },
    (post) => [index('posts_best_id_index').on(post.bestId)],
  )

  const comments = sqliteTable(
    'comments',
    {
      id: id(),
      body: commentText,
      postId: integer('post_id')
        .notNull()
        .references(() => posts.id),
      parentId: integer('parent_id').references(
        (): AnySQLiteColumn => comments.id,
      ),
    },
    (comment) => [
      index('comments_post_id_index').on(comment.postId),
      index('comments_parent_id_index').on(comment.parentId),
    ],
  )

  return [posts, comments]
}

const rows = `INSERT INTO posts (body) VALUES ('One'), ('Two');
  INSERT INTO comments (body, post_id, parent_id) VALUES ('a', 1, NULL), ('b', 2, 1);
  UPDATE posts SET best_id = 2 WHERE id = 1;`

const everything = [
  'SELECT * FROM posts',
  'SELECT * FROM comments',
  `SELECT child.name, reference."from", reference."table"
  FROM sqlite_master AS child, pragma_foreign_key_list(child.name) AS reference
  WHERE child.type = 'table' ORDER BY 1, 2`,
  "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY 1",
]

const readAll = async () => {
  const found = []

  for (const sql of everything) found.push(await lab().query(sql))

  return found
}

const required = () => text('body').notNull().default('')

test.each([
  ['the parent', { postText: required() }],
  ['the child', { commentText: required() }],
  ['both', { postText: required(), commentText: required() }],
])(
  'a rebuild of %s keeps rows, foreign keys and indexes',
  async (_name, change) => {
    await lab().change(tables())
    lab().write(rows)
    await lab().migrate()
    const before = await readAll()
    expect(before.map((found) => found.length)).toEqual([2, 2, 3, 3])

    expect(await lab().change(tables(change))).toContain('__old_')
    expect(await readAll()).toEqual(before)

    await expect(
      lab().query('INSERT INTO comments (post_id) VALUES (99)'),
    ).rejects.toThrow('FOREIGN KEY constraint failed')
  },
)

test('a parent with a new name keeps its records and gets a new index', async () => {
  const authors = sqliteTable('authors', { id: id() })

  const books = (column: string) =>
    sqliteTable(
      'books',
      {
        id: id(),
        parentId: integer(column)
          .notNull()
          .references(() => authors.id),
      },
      (book) => [index(`books_${column}_index`).on(book.parentId)],
    )

  await lab().change([authors, books('author_id')])

  lab().write(
    `INSERT INTO authors DEFAULT VALUES; INSERT INTO authors DEFAULT VALUES;
    INSERT INTO books (author_id) VALUES (2), (1);`,
  )

  const sql = await lab().change([authors, books('writer_id')], {
    'books.author_id': 'writer_id',
  })

  expect(sql).not.toContain('__old_')

  expect(await lab().query('SELECT id, writer_id FROM books')).toEqual([
    { id: 1, writer_id: 2 },
    { id: 2, writer_id: 1 },
  ])

  expect(
    await lab().query(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'books'",
    ),
  ).toEqual([{ name: 'books_writer_id_index' }])

  expect(
    await lab().query(
      `SELECT "from", "table" FROM pragma_foreign_key_list('books')`,
    ),
  ).toEqual([{ from: 'writer_id', table: 'authors' }])
})
