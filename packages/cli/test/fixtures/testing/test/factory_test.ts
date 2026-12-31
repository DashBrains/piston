import { expect, test } from 'vitest'
import { factory } from '@pistonjs/cli/testing'
import { PostFactory as ImportedPostFactory } from './factories/post_factory.js'

test('a factory uses the model and keeps defined overrides', async () => {
  const posts = factory(Post, ({ index }) => ({
    title: `Post ${index}`,
    body: 'Default body',
  }))

  const original = await posts.create({ title: undefined, body: null })
  expect(original.summary()).toBe('POST 1')
  expect(original.body).toBeNull()

  expect(await posts.createMany(2)).toMatchObject([
    { title: 'Post 2', body: 'Default body' },
    { title: 'Post 3', body: 'Default body' },
  ])

  await expect(posts.create({ title: 'a'.repeat(121) })).rejects.toThrow(
    RecordInvalid,
  )
})

test('an existing parent can override the factory default', async () => {
  expect(PostFactory).toBe(ImportedPostFactory)
  const post = await PostFactory.create({ title: 'Parent' })
  const comment = await CommentFactory.create({ postId: post.id })
  const withNewParent = await CommentFactory.create()

  expect(comment.postId).toBe(post.id)
  expect(comment.body).toBe('Comment 1')
  expect(withNewParent.postId).toBe(post.id + 1)
  expect(withNewParent.body).toBe('Comment 2')
  expect(await Post.count()).toBe(3)
})
