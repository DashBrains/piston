import { beforeEach, expect, test, vi } from 'vitest'
import { Model, RecordHasChildren, belongsTo, hasMany } from '../src/index.js'
import * as blog from './blog/index.js'
import { d1 } from './d1.js'
import { createTables } from './support/tables.js'

const { Comment, Post, User } = blog

beforeEach(async () => {
  vi.restoreAllMocks()
  await createTables(blog)
})

test('deletes children with their parent in one batch', async () => {
  await Post.create({ title: 'First' })
  await Post.create({ title: 'Second' })
  await Comment.create({ body: 'a', postId: 1 })
  await Comment.create({ body: 'b', postId: 1, parentId: 1 })
  await Comment.create({ body: 'c', postId: 1, parentId: 2 })
  await Comment.create({ body: 'kept', postId: 2 })
  const batch = vi.spyOn(d1, 'batch')

  await (await Post.find(1)).destroy()

  expect(batch).toHaveBeenCalledOnce()
  expect(await Post.count()).toBe(1)
  expect((await Comment.order('id')).map(({ body }) => body)).toEqual(['kept'])
})

test('deletes every reply below a comment', async () => {
  await Post.create({ title: 'News' })
  await Comment.create({ body: 'a', postId: 1 })
  await Comment.create({ body: 'b', postId: 1, parentId: 1 })
  await Comment.create({ body: 'c', postId: 1, parentId: 2 })
  await Comment.create({ body: 'kept', postId: 1 })

  await (await Comment.find(1)).destroy()

  expect((await Comment.order('id')).map(({ body }) => body)).toEqual(['kept'])
})

test('refuses to delete a parent that still has children', async () => {
  const user = await User.create({ name: 'Ada' })
  await Post.create({ title: 'News' })
  await Comment.create({ body: 'a', postId: 1, authorId: user.id })

  const error = await user.destroy().catch((reason: unknown) => reason)
  expect(error).toBeInstanceOf(RecordHasChildren)
  expect(error).toMatchObject({ model: 'User', id: 1 })
  expect(await User.count()).toBe(1)
})

test('deletes nothing when a grandchild stops it', async () => {
  class Report extends Model.fields({
    comment: belongsTo(() => Comment).required(),
  }) {}

  await createTables({ ...blog, Report })
  await Post.create({ title: 'News' })
  await Comment.create({ body: 'a', postId: 1 })
  await Report.create({ commentId: 1 })

  await expect((await Post.find(1)).destroy()).rejects.toThrow(
    'Post 1 was not deleted',
  )

  expect([await Post.count(), await Comment.count()]).toEqual([1, 1])
})

test('refuses to delete a record that points at its own child', async () => {
  const post = await Post.create({ title: 'News' })
  const comment = await Comment.create({ body: 'a', postId: post.id })
  await post.update({ bestCommentId: comment.id })

  await expect(post.destroy()).rejects.toThrow(RecordHasChildren)
  expect(await Comment.count()).toBe(1)

  await post.update({ bestCommentId: null })
  await post.destroy()
  expect(await Comment.count()).toBe(0)
})

test('refuses deletes that form a circle', async () => {
  class Left extends Model.fields({ right: belongsTo(() => Right) }) {
    rights = hasMany<Model>(() => Right, { onDelete: 'delete' })
  }

  class Right extends Model.fields({ left: belongsTo<Left>(() => Left) }) {
    lefts = hasMany<Model>(() => Left, { onDelete: 'delete' })
  }

  await createTables({ Left, Right })
  const left = await Left.create({})
  await Right.create({ leftId: left.id })

  await expect(left.destroy()).rejects.toThrow('a circle: Left, Right, Left')
})

test('deletes a model after those that belong to it, in any order', async () => {
  class Root extends Model.fields({}) {
    // The rights belong to the lefts too, so they have to go first.
    lefts = hasMany(() => Left, { onDelete: 'delete' })
    rights = hasMany(() => Right, { onDelete: 'delete' })
  }

  class Left extends Model.fields({
    root: belongsTo<Root>(() => Root).required(),
  }) {}

  class Right extends Model.fields({
    root: belongsTo<Root>(() => Root).required(),
    left: belongsTo(() => Left).required(),
  }) {}

  await createTables({ Root, Left, Right })
  const root = await Root.create({})
  const left = await Left.create({ rootId: root.id })
  await Right.create({ rootId: root.id, leftId: left.id })

  await root.destroy()
  expect([await Left.count(), await Right.count()]).toEqual([0, 0])
})

test('deletes a model that it reaches in two ways', async () => {
  class Shop extends Model.fields({}) {
    goods = hasMany(() => Good, { onDelete: 'delete' })
    sales = hasMany(() => Sale, { onDelete: 'delete' })
  }

  class Good extends Model.fields({ shop: belongsTo<Shop>(() => Shop) }) {
    lines = hasMany<SaleLine>(() => SaleLine, { onDelete: 'delete' })
  }

  class Sale extends Model.fields({ shop: belongsTo<Shop>(() => Shop) }) {
    lines = hasMany<SaleLine>(() => SaleLine, { onDelete: 'delete' })
  }

  class SaleLine extends Model.fields({
    good: belongsTo<Good>(() => Good),
    sale: belongsTo<Sale>(() => Sale),
    // One line can stand below a good, and the line it replaces below a sale.
    replaces: belongsTo<SaleLine>(() => SaleLine),
  }) {}

  await createTables({ Shop, Good, Sale, SaleLine })
  const { id: shopId } = await Shop.create({})
  const { id: goodId } = await Good.create({ shopId })
  const { id: saleId } = await Sale.create({ shopId })
  await SaleLine.create({ goodId, saleId })
  const first = await SaleLine.create({ goodId })
  const second = await SaleLine.create({ saleId, replacesId: first.id })
  await SaleLine.create({ goodId, replacesId: second.id })
  const kept = await Good.create({})

  await (await Shop.find(shopId)).destroy()
  expect(await SaleLine.count()).toBe(0)
  expect((await Good.order('id')).map(({ id }) => id)).toEqual([kept.id])
})

test('advises onDelete only where a hasMany() exists', () => {
  expect(new RecordHasChildren('User', 1).message).toBe(
    "User 1 was not deleted, because other records belong to it or to its children. Delete those first. If they have a hasMany(), { onDelete: 'delete' } on it does that.",
  )
})
