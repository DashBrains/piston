import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { expect, test } from 'vitest'
import {
  after,
  authors,
  before,
  edit,
  id,
  posts,
  rows,
  undoSql,
  write,
} from './support/edited-posts.js'
import { labPerTest } from './support/lab-per-test.js'

const lab = labPerTest()

test('a column that a migration added by hand keeps its values', async () => {
  await lab().change(before)

  lab().write(
    `${rows} ALTER TABLE posts ADD Extra TEXT;
    ALTER TABLE posts ADD size INTEGER GENERATED ALWAYS AS (length(slug)) VIRTUAL;
    UPDATE posts SET extra = 'mine';`,
  )

  const refused = lab().generate(after)

  await expect(refused).rejects.toThrow(
    'by hand: column Extra, column size, size GENERATED ALWAYS AS',
  )

  await expect(refused).rejects.toThrow('copy the values of Extra and size')

  lab().write(
    `CREATE TABLE kept AS SELECT id, extra FROM posts;\n${await undoSql(refused)}`,
  )

  await lab().generate(after)

  lab().edit(
    'CREATE UNIQUE INDEX',
    'ALTER TABLE posts ADD extra TEXT;\nCREATE UNIQUE INDEX',
  )

  lab().write(
    `UPDATE posts SET extra = (SELECT extra FROM kept WHERE kept.id = posts.id);
    DROP TABLE kept;`,
  )

  await lab().migrate()

  expect(await lab().query('SELECT rating, extra FROM posts')).toEqual([
    { rating: 5, extra: 'mine' },
    { rating: 1, extra: 'mine' },
  ])
})

test.each(['posts_slug_unique', 'Posts_Slug_Unique'])(
  'a rename that makes the edited index %s again is refused',
  async (name) => {
    await lab().generate(before)
    edit('(`slug`);', '(`slug`) WHERE slug IS NOT NULL;')(lab())
    edit('INDEX `posts_slug_unique`', `INDEX \`${name}\``)(lab())
    lab().write(rows)

    const change = () =>
      lab().generate([authors, posts('articles')], { posts: 'articles' })

    const refused = change()

    await expect(refused).rejects.toThrow(`by hand: index ${name}`)
    lab().write(await undoSql(refused))
    await change()
    await lab().migrate()
    expect(await lab().query('SELECT * FROM articles')).toHaveLength(2)
  },
)

test('edits do not stop a change that keeps the table', async () => {
  await lab().generate(before)
  edit('`slug` text', '`slug` text COLLATE NOCASE')(lab())
  write('CREATE INDEX posts_note ON posts (note);')(lab())
  await lab().migrate()

  const added = sqliteTable('posts', {
    id: id(),
    slug: text('slug').unique(),
    note: text('note').default('CHECK (x) COLLATE y'),
    rating: integer('rating'),
    authorId: integer('author_id').references(() => authors.id),
    summary: text('summary'),
  })

  expect(await lab().change([authors, added])).toBe(
    'ALTER TABLE `posts` ADD `summary` text;',
  )
})

test('a refusal says when its SQL converts values', async () => {
  await lab().generate(before)
  edit('`rating` integer', '`rating` text')(lab())
  await lab().migrate()

  await expect(lab().generate(after)).rejects.toThrow(
    'SQLite converts the values of rating to another type',
  )
})
