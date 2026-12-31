import { expect, test } from 'vitest'

test('a post stores its title and publication date', async () => {
  const publishedAt = new Date('2026-12-30T12:00:00Z')
  const post = await Post.create({ title: 'First post', publishedAt })

  expect(await Post.find(post.id)).toMatchObject({
    title: 'First post',
    body: null,
    publishedAt,
  })
})

test('published posts leave out drafts', async () => {
  const draft = await PostFactory.create()
  const published = await PostFactory.create({ publishedAt: new Date() })

  const posts = await Post.published()

  expect(posts.map(({ id }) => id)).toEqual([published.id])
  expect(draft.publishedAt).toBeNull()
})

test('a title has at most 120 characters', async () => {
  await expect(Post.create({ title: 'a'.repeat(121) })).rejects.toThrow(
    RecordInvalid,
  )
})

test('deleting a post deletes its comments', async () => {
  const post = await PostFactory.create()
  const comment = await CommentFactory.create({ postId: post.id })

  const found = await Post.include('comments').find(post.id)
  expect(found.comments.map(({ id }) => id)).toEqual([comment.id])

  await post.destroy()
  expect(await Comment.where({ postId: post.id }).count()).toBe(0)
})
