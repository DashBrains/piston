import { Model, string } from '@pistonjs/database'
import {
  type ObjectMigration,
  type ObjectTables,
  objectTables,
} from '@pistonjs/database/objects'
import { DurableObject } from '@pistonjs/objects'

const WakePostModel: ReturnType<
  typeof Model.fields<
    typeof Model,
    {
      body: ReturnType<typeof string>
    }
  >
> = Model.fields({ body: string() })

class WakePost extends WakePostModel {
  static override tableName = 'posts'
}

export class WakeStore extends DurableObject {
  static override models = [WakePost]

  readonly #bodyAtWake = WakePost.find(1).then(({ body }) => body)

  override async alarm(): Promise<void> {
    await WakePost.create({ body: 'From the alarm' })
  }

  bodyAtWake(): Promise<string | null> {
    return this.#bodyAtWake
  }
}

const initial: ObjectMigration = {
  name: '20261231080000_create_posts.sql',
  queries: [
    'CREATE TABLE posts (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)',
    'CREATE TABLE comments (id INTEGER PRIMARY KEY, post_id INTEGER NOT NULL REFERENCES posts (id))',
    'CREATE TABLE likes (post_id INTEGER REFERENCES posts (id) ON DELETE RESTRICT)',
    "INSERT INTO posts (body, created_at, updated_at) VALUES ('One', 1, 1), (NULL, 1, 1), ('Three', 1, 1)",
    'INSERT INTO comments (post_id) VALUES (1), (1), (2)',
    'INSERT INTO likes VALUES (1)',
    'DELETE FROM posts WHERE id = 3',
  ],
}

const second: ObjectMigration = {
  name: '20261231090000_update_posts.sql',
  queries: [
    'CREATE TABLE unfinished (id INTEGER PRIMARY KEY)',
    "UPDATE posts SET body = 'Half written' WHERE id = 1",
    'PRAGMA defer_foreign_keys = true;',
    'INSERT INTO comments (post_id) VALUES (99)',
  ],
}

// The parent-table rebuild from packages/cli/test/rebuilds.test.ts.
const rebuild: ObjectMigration = {
  name: second.name,
  queries: [
    'CREATE TABLE unfinished (id INTEGER PRIMARY KEY)',
    'PRAGMA defer_foreign_keys = true;',
    'CREATE TABLE `__old_posts` AS SELECT * FROM `posts`;',
    "UPDATE sqlite_sequence SET name = '__old_posts' WHERE name = 'posts' COLLATE NOCASE;",
    'DROP TABLE `posts`;',
    "CREATE TABLE `posts` (`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL, `body` text DEFAULT 'It''s empty' NOT NULL, `created_at` integer NOT NULL, `updated_at` integer NOT NULL);",
    "INSERT INTO `posts` (`id`, `body`, `created_at`, `updated_at`) SELECT `id`, coalesce(`body`, 'It''s empty'), `created_at`, `updated_at` FROM `__old_posts`;",
    "DELETE FROM sqlite_sequence WHERE name = 'posts';",
    "UPDATE sqlite_sequence SET name = 'posts' WHERE name = '__old_posts';",
    'DROP TABLE `__old_posts`;',
  ],
}

export const older = '20261231070000_add_source.sql'

const olderMigration: ObjectMigration = {
  name: older,
  queries: ["ALTER TABLE posts ADD COLUMN source TEXT DEFAULT 'older'"],
}

const versions = {
  broken: objectTables(WakeStore, [initial, second]),
  brokenSql: objectTables(WakeStore, [
    initial,
    { name: second.name, queries: ['INSERT INTO missing VALUES (1)'] },
  ]),
  deferralTurnedOff: objectTables(WakeStore, [
    initial,
    {
      name: second.name,
      queries: [
        'PRAGMA defer_foreign_keys = true',
        'INSERT INTO comments (post_id) VALUES (99)',
        'PRAGMA defer_foreign_keys = false',
      ],
    },
  ]),
  results: objectTables(WakeStore, [
    initial,
    {
      name: second.name,
      queries: [
        "UPDATE posts SET body = 'Changed' RETURNING id",
        'SELECT * FROM likes',
        'DROP TABLE likes',
      ],
    },
  ]),
  fixed: objectTables(WakeStore, [
    // An already applied migration must not run again, even across eviction.
    { name: initial.name, queries: ['SELECT * FROM must_not_run'] },
    rebuild,
  ]),
  older: objectTables(WakeStore, [olderMigration, initial, rebuild]),
}

let version: keyof typeof versions = 'broken'

export function wakeWith(next: keyof typeof versions): void {
  version = next
}

export const wakeTables: ObjectTables = {
  open(storage) {
    versions[version].open(storage)
  },
  appliedMigrations: versions.broken.appliedMigrations,
  run: versions.broken.run,
}
