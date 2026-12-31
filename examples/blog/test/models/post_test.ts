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
  await Post.create({ title: 'Draft' })
  await Post.create({ title: 'Published', publishedAt: new Date() })

  const posts = await Post.published()

  const titles = posts.map(({ title }) => title)

  expect(titles).toContain('Published')
  expect(titles).not.toContain('Draft')
})

test('a title has at most 120 characters', async () => {
  await expect(Post.create({ title: 'a'.repeat(121) })).rejects.toThrow(
    RecordInvalid,
  )
})

test('deleting a post deletes its comments', async () => {
  const post = await Post.create({ title: 'First post' })
  await Comment.create({ body: 'Nice', postId: post.id })

  const found = await Post.include('comments').find(post.id)
  expect(found.comments.map(({ body }) => body)).toEqual(['Nice'])

  await post.destroy()
  expect(await Comment.where({ postId: post.id }).count()).toBe(0)
})
