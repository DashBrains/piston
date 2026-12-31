import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { expect } from 'vitest'
import { type MigrationLab } from './migration-lab.js'

export const id = () => integer('id').primaryKey({ autoIncrement: true })
export const authors = sqliteTable('authors', { id: id() })

export const posts = (name: string, rating = integer('rating')) =>
  sqliteTable(name, {
    id: id(),
    slug: text('slug').unique(),
    note: text('note').default('CHECK (x) COLLATE y'),
    rating,
    authorId: integer('author_id').references(() => authors.id),
  })

export const before = [authors, posts('posts')]
export const after = [
  authors,
  posts('posts', integer('rating').notNull().default(1)),
]

export const rows = `INSERT INTO authors DEFAULT VALUES;
  INSERT INTO posts (slug, rating, author_id) VALUES ('one', 5, 1), ('two', NULL, 1);`

export type Edit = (migrations: MigrationLab) => void

export const edit =
  (from: string, to: string): Edit =>
  (migrations) => {
    migrations.edit(from, to)
  }

export const write =
  (sql: string): Edit =>
  (migrations) => {
    migrations.write(sql)
  }

/** Follows the advice in a refusal, which holds the SQL that undoes the edit. */
export async function undoSql(change: Promise<unknown>): Promise<string> {
  const message = await change.then(
    () => 'The change was not refused.',
    (error: unknown) => (error instanceof Error ? error.message : ''),
  )

  const [, sql, end] = message.split('\n\n')
  expect(message).toContain('--empty and put this SQL in the new file.')
  expect(end).toMatch(/^Then generate this change again/)

  return sql ?? ''
}
