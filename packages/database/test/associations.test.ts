import { inspect } from 'node:util'
import { getTableConfig } from 'drizzle-orm/sqlite-core'
import { beforeEach, expect, test, vi } from 'vitest'
import { Model, belongsTo, hasMany, integer, string } from '../src/index.js'
import * as blog from './blog/index.js'
import { d1 } from './d1.js'
import { createTables, recordSql } from './support/tables.js'

const { Comment, Post, User } = blog

beforeEach(async () => {
  vi.restoreAllMocks()
  await createTables(blog)
})

test('adds a foreign key and an index for a parent', () => {
  const { columns, foreignKeys, indexes } = getTableConfig(Comment.table)

  const references = foreignKeys.map((key) => {
    const { columns: from, foreignTable } = key.reference()

    return [from[0]?.name, getTableConfig(foreignTable).name, key.onDelete]
  })

  expect(references).toEqual([
    ['post_id', 'posts', undefined],
    ['author_id', 'users', undefined],
    ['parent_id', 'comments', undefined],
  ])

  expect(columns.find(({ name }) => name === 'post_id')?.notNull).toBe(true)
  expect(columns.find(({ name }) => name === 'author_id')?.notNull).toBe(false)

  expect(indexes.map(({ config }) => config.name)).toEqual([
    'comments_post_id_index',
    'comments_author_id_index',
    'comments_parent_id_index',
  ])
})

test('loads a parent and children when awaited', async () => {
  const post = await Post.create({ title: 'News' })
  const comment = await Comment.create({ body: 'Hi', postId: post.id })
  await Comment.create({ body: 'Again', postId: post.id })

  expect((await comment.post).title).toBe('News')
  expect(await comment.author).toBeNull()
  expect(await comment.postTitle()).toBe('News')
  expect((await post.comments).map(({ body }) => body)).toEqual(['Hi', 'Again'])
  expect((await (await Post.find(1)).firstComment())?.body).toBe('Hi')
})

test('an unsaved record has no children', async () => {
  const statements = recordSql()
  const post = new Post({ title: 'News' })
  expect(await post.comments).toEqual([])
  expect(statements).toEqual([])

  await post.save()
  await Comment.create({ body: 'Hi', postId: post.id })
  expect(await post.comments).toHaveLength(1)
})

test('includes children with one more query', async () => {
  const first = await Post.create({ title: 'First' })
  const second = await Post.create({ title: 'Second' })
  await Post.create({ title: 'Third' })
  await Comment.create({ body: 'a', postId: second.id })
  await Comment.create({ body: 'b', postId: first.id })
  await Comment.create({ body: 'c', postId: second.id })
  const statements = recordSql()

  const posts = await Post.order('id').include('comments')
  expect(statements).toHaveLength(2)

  expect(posts.map((post) => post.comments.map(({ body }) => body))).toEqual([
    ['b'],
    ['a', 'c'],
    [],
  ])

  expect(await posts[0]?.comments).toHaveLength(1)
  expect(statements).toHaveLength(2)
})

test('includes parents with one more query', async () => {
  const user = await User.create({ name: 'Ada' })
  const post = await Post.create({ title: 'News', authorId: user.id })
  await Comment.create({ body: 'a', postId: post.id, authorId: user.id })
  await Comment.create({ body: 'b', postId: post.id })
  const statements = recordSql()

  const comments = await Comment.order('id').include('post', 'author', 'parent')

  expect(comments.map(({ post: { title } }) => title)).toEqual(['News', 'News'])
  expect(comments.map(({ author }) => author?.name)).toEqual(['Ada', undefined])
  expect(comments[0]?.parent).toBeNull()
  // No comment has a parent, so that needs no query.
  expect(statements).toHaveLength(3)
})

test('includes with find and first', async () => {
  const post = await Post.create({ title: 'News' })
  await Comment.create({ body: 'a', postId: post.id })

  expect((await Post.include('comments').find('1')).comments).toHaveLength(1)
  expect((await Post.include('comments').first())?.comments).toHaveLength(1)
})

test('includes the children of more than 100 parents', async () => {
  await d1.exec(
    `with recursive n(i) as (select 1 union all select i + 1 from n where i < 250) insert into posts (title, status, created_at, updated_at) select 'Post ' || i, 'draft', 0, 0 from n`,
  )

  await d1.exec(
    `insert into comments (body, post_id, created_at, updated_at) select 'On ' || id, id, 0, 0 from posts`,
  )

  const statements = recordSql()
  const posts = await Post.include('comments')

  expect(statements).toHaveLength(2)
  expect(posts).toHaveLength(250)

  for (const { id, comments } of posts) {
    expect(comments.map(({ body }) => body)).toEqual([`On ${id}`])
  }
})

test('loads the new parent after the foreign key changes', async () => {
  await Post.create({ title: 'First' })
  await Post.create({ title: 'Second' })
  await Comment.create({ body: 'a', postId: 1 })
  const comment = await Comment.include('post').find(1)

  await comment.update({ postId: 2 })
  expect((await comment.post).title).toBe('Second')
  await comment.update({ postId: 1 })
  expect(comment.post.title).toBe('First')
})

test('reloads included associations with the record', async () => {
  await Post.create({ title: 'News' })
  const post = await Post.include('comments').find(1)
  await Comment.create({ body: 'a', postId: 1 })
  expect(post.comments).toHaveLength(0)

  await post.reload()
  expect(post.comments).toHaveLength(1)
})

test('writes included associations as JSON', async () => {
  await Post.create({ title: 'News' })
  await Comment.create({ body: 'a', postId: 1 })

  const plain = JSON.parse(JSON.stringify(await Post.find(1)))
  expect(plain).toMatchObject({ title: 'News', authorId: null })
  expect(plain).not.toHaveProperty('comments')
  expect(plain).not.toHaveProperty('author')

  const query = Post.include('comments', 'author')
  const [json] = JSON.parse(JSON.stringify(await query))

  expect(json).toMatchObject({
    author: null,
    comments: [{ body: 'a', postId: 1 }],
  })

  expect(json.comments[0]).not.toHaveProperty('post')
})

test('rejects an unknown association', async () => {
  await Post.create({ title: 'News' })
  const query = Post.include('missing' as 'comments')

  await expect(query).rejects.toThrow('Post has no association named missing')
})

test('explains a hasMany() that it cannot match to a belongsTo()', async () => {
  class Message extends Model.fields({
    sender: belongsTo(() => Person),
    receiver: belongsTo(() => Person),
  }) {}

  class Person extends Model.fields({ name: string() }) {
    messages = hasMany(() => Message)
    posts = hasMany(() => Post)
  }

  await createTables({ Message, Person })
  const person = await Person.create({ name: 'Ada' })

  await expect(person.messages).rejects.toThrow(
    "as sender and receiver, so hasMany() cannot choose. Add { by: 'sender' }",
  )

  await expect(person.posts).rejects.toThrow('Add belongsTo(() => Person)')
})

test('keeps an included association when its foreign key changes', async () => {
  await Post.create({ title: 'First' })
  await Post.create({ title: 'Second' })
  await Comment.create({ body: 'a', postId: 1 })
  const comment = await Comment.include('post').find(1)
  await (await Comment.find(1)).update({ postId: 2 })

  await comment.reload()
  expect(comment.post.title).toBe('Second')

  await comment.update({ postId: 1 })
  expect(comment.toJSON()).not.toHaveProperty('post')
  await comment.reload()
  expect(comment.post.title).toBe('First')
})

test('an included parent is null once its foreign key is empty', async () => {
  await User.create({ name: 'Ada' })
  await Post.create({ title: 'News', authorId: 1 })
  const post = await Post.include('author').find(1)
  const statements = recordSql()

  post.authorId = null
  expect(post.author).toBeNull()
  expect(await post.author).toBeNull()
  expect(statements).toEqual([])
})

test('refuses to write an association that is not loaded as JSON', async () => {
  await Post.create({ title: 'News', authorId: null })
  const post = await Post.find(1)

  for (const response of [
    { comments: post.comments },
    { author: post.author },
  ]) {
    expect(() => JSON.stringify(response)).toThrow(
      'Await it, or load it with include()',
    )
  }
})

test('shows a record without the insides of its associations', async () => {
  const post = await Post.create({ title: 'News' })

  expect(inspect(post)).toContain('comments: Children {}')
  expect(inspect(post)).not.toContain('[Function')
})

test('rejects names that collide', () => {
  expect(() =>
    Model.fields({ post: belongsTo(() => Post), postId: integer() }),
  ).toThrow('cannot define both post and postId')

  expect(() => Model.fields({ save: belongsTo(() => Post) })).toThrow(
    'cannot have a field named save',
  )
})
