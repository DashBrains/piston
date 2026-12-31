import { getTableName } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { Model, belongsTo, string } from '../src/index.js'
import { schemasOf } from '../src/schema/index.js'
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
  expect(schemasOf({ Post, NoFields, unrelated: class {} })).toEqual({
    database: { posts: Post.table },
    objects: {},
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

  const { database: tables } = schemasOf({ LegacyConstructor, LegacyPrototype })

  expect(Object.keys(tables)).toEqual(['constructor', '__proto__'])
  expect(tables['constructor']).toBe(LegacyConstructor.table)
  expect(tables['__proto__']).toBe(LegacyPrototype.table)
})

it('rejects two definitions of the same table in one schema', () => {
  expect(() => schemasOf({ Post, LegacyPost })).toThrow(
    'Post and LegacyPost both use the table posts.',
  )
})

describe('object schemas', () => {
  it('routes models listed in static models to their object classes, including inherited and shared models', () => {
    class Category extends Model.fields({ name: string().required() }) {}
    class Product extends Model.fields({
      name: string().required(),
      category: belongsTo(() => Category),
    }) {}
    class BaseStore {
      static models = [Category, Product]
    }
    class Store extends BaseStore {}
    class Warehouse {
      static models = [Category]
    }
    class Counter {}

    const schemas = schemasOf(
      { Post, Category, Product, BaseStore, Store, Warehouse, Counter },
      ['Store', 'Warehouse', 'Counter'],
    )

    expect(schemas).toEqual({
      database: { posts: Post.table },
      objects: {
        Store: { categories: Category.table, products: Product.table },
        Warehouse: { categories: Category.table },
      },
    })
  })

  it('allows the same table name in different databases and rejects duplicates within one object', () => {
    class StorePost extends Model.fields({ title: string() }) {
      static override readonly tableName = 'posts'
    }
    class WarehousePost extends Model.fields({ title: string() }) {
      static override readonly tableName = 'posts'
    }
    class Store {
      static models = [StorePost]
    }
    class Warehouse {
      static models = [WarehousePost]
    }
    class DuplicateStore {
      static models = [StorePost, LegacyPost]
    }

    expect(
      schemasOf({ Post, StorePost, WarehousePost, Store, Warehouse }, [
        'Store',
        'Warehouse',
      ]),
    ).toEqual({
      database: { posts: Post.table },
      objects: {
        Store: { posts: StorePost.table },
        Warehouse: { posts: WarehousePost.table },
      },
    })

    expect(() =>
      schemasOf({ StorePost, LegacyPost, DuplicateStore }, ['DuplicateStore']),
    ).toThrow(
      'StorePost and LegacyPost both use the table posts in DuplicateStore.',
    )
  })

  it('ignores static models on unexported base classes when no exported object uses them', () => {
    class Product extends Model.fields({ name: string() }) {}
    class BaseStore {
      static models = [Product]
    }

    expect(schemasOf({ Product, BaseStore }, [])).toEqual({
      database: { products: Product.table },
      objects: {},
    })
  })

  it('refuses belongsTo references across D1 and object databases', () => {
    class Product extends Model.fields({ name: string() }) {}
    class Review extends Model.fields({
      product: belongsTo(() => Product),
    }) {}
    class OrderItem extends Model.fields({
      post: belongsTo(() => Post),
    }) {}
    class StockNote extends Model.fields({
      product: belongsTo(() => Product),
    }) {}
    class Store {
      static models = [Product]
    }
    class BrokenStore {
      static models = [OrderItem]
    }
    class Warehouse {
      static models = [StockNote]
    }

    expect(() => schemasOf({ Product, Review, Store }, ['Store'])).toThrow(
      /Review.*D1.*Product.*Store/,
    )

    expect(() =>
      schemasOf({ Post, OrderItem, BrokenStore }, ['BrokenStore']),
    ).toThrow(/OrderItem.*BrokenStore.*Post.*D1/)

    expect(() =>
      schemasOf({ Product, StockNote, Store, Warehouse }, [
        'Store',
        'Warehouse',
      ]),
    ).toThrow(/StockNote.*Warehouse.*Product.*Warehouse\.models/)
  })

  it('allows self-references inside an object', () => {
    class Node extends Model.fields({
      parent: belongsTo<Node>(() => Node),
    }) {}
    class Tree {
      static models = [Node]
    }

    expect(schemasOf({ Node, Tree }, ['Tree'])).toEqual({
      database: {},
      objects: { Tree: { nodes: Node.table } },
    })
  })

  it('rejects invalid static models entries', () => {
    class NotAnArray {
      static models = Post
    }
    class MissingFields {
      static models = [NoFields]
    }
    class NotAModel {
      static models = [class Plain {}]
    }

    expect(() => schemasOf({ NotAnArray }, ['NotAnArray'])).toThrow(
      'NotAnArray.models must be an array',
    )

    expect(() =>
      schemasOf({ NoFields, MissingFields }, ['MissingFields']),
    ).toThrow('MissingFields.models: NoFields has no fields.')

    expect(() => schemasOf({ NotAModel }, ['NotAModel'])).toThrow(
      'NotAModel.models: Plain is not a model class.',
    )
  })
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
