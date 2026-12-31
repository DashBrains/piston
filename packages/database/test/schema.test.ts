import { getTableName } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { Model, string } from '../src/index.js'
import { tablesOf } from '../src/schema/index.js'
import { d1 } from './d1.js'

class Post extends Model.fields({ title: string().required() }) {}
class BlogPost extends Model.fields({ title: string() }) {}
class SalesPerson extends Model.fields({ name: string() }) {}
class News extends Model.fields({ headline: string() }) {}
class NoFields extends Model {}
class Marker extends Model.fields({}) {
  static override readonly tableName = 'posts'
}
class LegacyPost extends Model.fields({ title: string().required() }) {
  static override readonly tableName = 'posts'
}

it('derives table names and maps acronyms, numbers and camelCase to column names', () => {
  class Contact extends Model.fields({
    htmlURL: string(),
    address2: string(),
    address2Line: string(),
  }) {}

  expect(
    [Post, BlogPost, SalesPerson, News].map((model) =>
      getTableName(model.table),
    ),
  ).toEqual(['posts', 'blog_posts', 'sales_people', 'news'])

  expect(Contact.table.htmlURL.name).toBe('html_url')
  expect(Contact.table.address2.name).toBe('address2')
  expect(Contact.table.address2Line.name).toBe('address2_line')
  expect(Contact.table).toBe(Contact.table)
})

it('collects model tables and skips classes without fields', () => {
  expect(tablesOf({ Post, NoFields, unrelated: class {} })).toEqual({
    posts: Post.table,
  })

  expect(() => NoFields.table).toThrow('NoFields has no fields.')
})

it('collects table names that also exist on Object.prototype', () => {
  class LegacyConstructor extends Model.fields({ title: string() }) {
    static override readonly tableName = 'constructor'
  }
  class LegacyPrototype extends Model.fields({ title: string() }) {
    static override readonly tableName = '__proto__'
  }

  const tables = tablesOf({ LegacyConstructor, LegacyPrototype })

  expect(Object.keys(tables)).toEqual(['constructor', '__proto__'])
  expect(tables['constructor']).toBe(LegacyConstructor.table)
  expect(tables['__proto__']).toBe(LegacyPrototype.table)
})

it('rejects two definitions of the same table in one schema', () => {
  expect(() => tablesOf({ Post, LegacyPost })).toThrow(
    'Post and LegacyPost both use the table posts.',
  )
})

it('rejects field names that map to the same SQLite column', () => {
  expect(() => {
    class Contact extends Model.fields({
      htmlURL: string(),
      htmlUrl: string(),
    }) {}

    return Contact.table
  }).toThrow(/htmlURL.*htmlUrl.*html_url/)

  expect(() => {
    class Contact extends Model.fields({ created_at: string() }) {}

    return Contact.table
  }).toThrow(/createdAt.*created_at/)
})

describe('shared tables', () => {
  beforeEach(async () => {
    await d1.prepare('DROP TABLE IF EXISTS posts').run()

    await d1
      .prepare(
        `CREATE TABLE posts (
        id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      )`,
      )
      .run()
  })

  it('reads and writes a shared table through either model', async () => {
    const post = await Post.create({ title: 'Original' })
    const legacy = await LegacyPost.find(post.id)

    expect(getTableName(LegacyPost.table)).toBe('posts')
    expect(legacy).toBeInstanceOf(LegacyPost)
    expect(legacy.title).toBe('Original')
    await legacy.update({ title: 'Revised' })
    expect((await Post.find(post.id)).title).toBe('Revised')
  })

  it('reads only built-in fields on a model with an empty field declaration', async () => {
    const post = await Post.create({ title: 'Original' })

    const marker = await Marker.find(post.id)

    expect(marker.toJSON()).toEqual({
      id: post.id,
      createdAt: post.createdAt,
      updatedAt: post.updatedAt,
    })
  })
})

it('explains that a model needs a class of its own', () => {
  const Unnamed = Model.fields({ title: string() })

  expect(() => Unnamed.table).toThrow('A model needs a class of its own.')
})
