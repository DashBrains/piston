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
