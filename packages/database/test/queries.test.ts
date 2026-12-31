import { like, or, sql } from 'drizzle-orm'
import { beforeEach, expect, test, vi } from 'vitest'
import { RecordNotFound } from '../src/index.js'
import * as blog from './blog/index.js'
import { d1 } from './d1.js'
import { createTables, recordSql } from './support/tables.js'

const { Post } = blog

beforeEach(async () => {
  vi.restoreAllMocks()
  await createTables(blog)
})

async function createPosts(): Promise<void> {
  await Post.create({
    title: 'First',
    views: 5,
    featured: true,
    publishedAt: new Date(1000),
  })

  await Post.create({ title: 'Second', views: 20, featured: false })
  await Post.create({ title: 'Third', publishedAt: new Date(3000) })
}

async function titles(query: PromiseLike<blog.Post[]>): Promise<string[]> {
  return (await query).map(({ title }) => title)
}

test('runs only when it is awaited, and again each time', async () => {
  await createPosts()
  const statements = recordSql()
  const query = Post.published().order('publishedAt', 'desc').limit(10)
  expect(statements).toEqual([])

  expect(await titles(query)).toEqual(['Third', 'First'])
  expect(await titles(query)).toEqual(['Third', 'First'])
  expect(statements).toHaveLength(2)
})

test('leaves the query it starts from unchanged', async () => {
  await createPosts()
  const published = Post.published()
  published.where({ title: 'First' }).limit(1)

  expect(await titles(published)).toEqual(['First', 'Third'])
})

test('returns records of the class, with its methods', async () => {
  await createPosts()
  const [post] = await Post.where({ title: 'First' })

  expect(post).toBeInstanceOf(Post)
  await post?.update({ title: 'Changed' })
  expect((await Post.find(1)).title).toBe('Changed')
})

test.each([
  ['a value', { title: 'Second' }, ['Second']],
  ['two fields', { title: 'First', views: 5 }, ['First']],
  ['null', { views: null }, ['Third']],
  ['a boolean', { featured: true }, ['First']],
  ['a date', { publishedAt: new Date(3000) }, ['Third']],
  ['a list', { title: ['First', 'Third'] }, ['First', 'Third']],
  ['a list of dates', { publishedAt: [new Date(1000)] }, ['First']],
  ['a list of booleans', { featured: [false] }, ['Second']],
  ['an empty list', { id: [] }, []],
  ['not null', { views: { not: null } }, ['First', 'Second']],
  ['not a value, with empty ones', { views: { not: 5 } }, ['Second', 'Third']],
  ['not a boolean', { featured: { not: true } }, ['Second', 'Third']],
  ['not in a list', { views: { not: [5] } }, ['Second', 'Third']],
  ['not in an empty list', { id: { not: [] } }, ['First', 'Second', 'Third']],
  ['a range', { views: { gte: 5, lt: 20 } }, ['First']],
  ['above', { views: { gt: 5 } }, ['Second']],
  ['until a date', { publishedAt: { lte: new Date(1000) } }, ['First']],
])('filters by %s', async (_name, filter, expected) => {
  await createPosts()

  expect(await titles(Post.where(filter).order('id'))).toEqual(expected)
})

test('takes a Drizzle condition for the rest', async () => {
  await createPosts()
  const { table } = Post

  expect(await titles(Post.where(like(table.title, '%ir%')))).toEqual([
    'First',
    'Third',
  ])

  // The brackets keep the "or" from widening the first condition.
  const query = Post.where({ title: 'First' }).where(
    sql`${table.views} = 5 or ${table.views} = 20`,
  )

  expect(await titles(query)).toEqual(['First'])
  expect(() => Post.where(or())).toThrow('where() needs a filter')
})

test('rejects a filter that would match by accident', () => {
  const where = (filter: object) => () => Post.where(filter)

  expect(where({ title: undefined })).toThrow('filter for title is undefined')
  expect(where({ views: { gt: undefined } })).toThrow('views is undefined')
  expect(where({ views: {} })).toThrow('filter for views is empty')
  expect(where({ views: { above: 1 } })).toThrow('no operator named above')
  expect(where({ views: [1, null] })).toThrow('cannot hold null')
  expect(where({ missing: 1 })).toThrow('Post has no field named missing')
  expect(where({ views: { in: [1] } })).toThrow('give a list to match any')
  expect(where(null as never)).toThrow('where() needs a filter')
  expect(where({ constructor: 1 })).toThrow('no field named constructor')
})

test.each([NaN, Infinity, -Infinity])('rejects %s in a filter', (value) => {
  for (const filter of [
    value,
    [1, value],
    { not: value },
    { not: [2, value] },
    { gt: value },
    { gte: value },
    { lt: value },
    { lte: value },
  ]) {
    expect(() => Post.where({ views: filter })).toThrow(
      `The filter for views cannot use ${value}`,
    )
  }
})

test('names the field, not its column, in the error for a filter', () => {
  const invalid = new Date(NaN)
  const where = (filter: object) => () => Post.where(filter)

  for (const filter of [invalid, [invalid], { not: [invalid] }]) {
    expect(where({ publishedAt: filter })).toThrow(
      'The filter for publishedAt cannot use Invalid Date',
    )
  }

  expect(where({ authorId: undefined })).toThrow('filter for authorId is')
  expect(where({ authorId: {} })).toThrow('filter for authorId is')
  expect(where({ authorId: [null] })).toThrow('A list for authorId cannot')
})

test('refuses to write a query as JSON', () => {
  expect(() => JSON.stringify({ posts: Post.published() })).toThrow(
    'A query for Post records cannot become JSON. Await it first.',
  )
})

test('rejects a direction that it does not know', () => {
  expect(() => Post.order('views', 'DESC' as never)).toThrow(
    'order() sorts by asc or desc, not DESC',
  )
})

test('sorts by more than one field', async () => {
  await Post.create({ title: 'Bb', views: 1 })
  await Post.create({ title: 'Aa', views: 1 })
  await Post.create({ title: 'Cc', views: 2 })

  expect(await titles(Post.order('views', 'desc').order('title'))).toEqual([
    'Cc',
    'Aa',
    'Bb',
  ])
})

test('rejects a limit that SQLite would ignore', () => {
  expect(() => Post.limit(-1)).toThrow('whole number from 0, not -1')
  expect(() => Post.limit(1.5)).toThrow('not 1.5')
})

test('returns the first record or null', async () => {
  expect(await Post.first()).toBeNull()
  await createPosts()

  expect((await Post.first())?.title).toBe('First')
  expect((await Post.order('id', 'desc').first())?.title).toBe('Third')
  expect(await Post.limit(0).first()).toBeNull()
})

test('counts without loading, up to the limit', async () => {
  await createPosts()

  expect(await Post.count()).toBe(3)
  expect(await Post.published().count()).toBe(2)
  expect(await Post.published().limit(1).count()).toBe(1)
})

test('finds a record only among those that match', async () => {
  await createPosts()

  expect((await Post.published().find('1')).title).toBe('First')
  await expect(Post.published().find(2)).rejects.toThrow(RecordNotFound)
  await expect(Post.find('1 or 1')).rejects.toThrow(RecordNotFound)
})

test('accepts a list past the 100 parameters that D1 allows', async () => {
  await createPosts()
  const id = Array.from({ length: 5000 }, (_, index) => index + 1)

  await expect(
    d1
      .prepare(`select ${id.slice(0, 101).map(() => '?')}`)
      .bind(...id.slice(0, 101))
      .run(),
  ).rejects.toThrow('too many SQL variables')

  expect(await Post.where({ id })).toHaveLength(3)
  expect(await Post.where({ id: { not: id } })).toHaveLength(0)
})

test('starts a query from a base class method', async () => {
  await createPosts()

  expect(await Post.newest().first()).toMatchObject({ id: 3 })
})

test('runs when an async function returns it', async () => {
  await createPosts()
  const find = async () => Post.published()

  expect(await find()).toHaveLength(2)
})
