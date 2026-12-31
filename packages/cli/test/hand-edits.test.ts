import { expect, test } from 'vitest'
import {
  type Edit,
  after,
  before,
  edit,
  rows,
  undoSql,
  write,
} from './support/edited-posts.js'
import { labPerTest } from './support/lab-per-test.js'

const lab = labPerTest()

test.each<[string, Edit]>([
  ['index posts_note', write('CREATE INDEX posts_note ON Posts (note);')],
  [
    'index posts_slug_unique',
    edit('(`slug`);', '(`slug`) WHERE slug IS NOT NULL;'),
  ],
  ['index posts_slug_unique', write('DROP INDEX posts_slug_unique;')],
  [
    'trigger posts_added',
    write(
      'CREATE TRIGGER posts_added AFTER INSERT ON posts BEGIN SELECT 1; END;',
    ),
  ],
  [
    'rating CHECK ( rating < 9 )',
    edit('`rating` integer', '`rating` integer CHECK (rating < 9)'),
  ],
  [
    'CHECK ( rating < 9 )',
    edit('`author_id` integer,', '`author_id` integer, CHECK (rating < 9),'),
  ],
  [
    'slug COLLATE NOCASE',
    edit('`slug` text', '`slug` text /* any case */ COLLATE NOCASE'),
  ],
  ['STRICT', edit('no action\n);', 'no action\n) STRICT;')],
  ['foreign key author_id', edit('ON DELETE no action', 'ON DELETE set null')],
  ['column slug', edit('`slug` text', '`slug` varchar(9)')],
])('a rebuild that would undo the %s is refused', async (name, change) => {
  await lab().generate(before)
  change(lab())
  lab().write(rows)
  await lab().migrate()
  const files = lab().files()

  const refused = lab().generate(after)

  await expect(refused).rejects.toThrow(
    `posts: This change would undo what a migration changed by hand: ${name}`,
  )

  expect(lab().files()).toEqual(files)
  lab().write(await undoSql(refused))
  await lab().change(after)

  expect(await lab().query('SELECT slug, rating FROM posts')).toEqual([
    { slug: 'one', rating: 5 },
    { slug: 'two', rating: 1 },
  ])
})
