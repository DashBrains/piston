import { exports } from 'cloudflare:workers'
import { expect, test } from 'vitest'

const origin = 'https://blog.test'

test('a comment form adds a comment to the post in the URL and redirects back', async () => {
  const post = await Post.create({ title: 'First post' })
  const other = await Post.create({ title: 'Another post' })

  const response = await exports.default.fetch(
    `${origin}/posts/${post.id}/comments`,
    {
      method: 'POST',
      redirect: 'manual',
      headers: { origin },
      body: new URLSearchParams({
        body: 'A comment',
        postId: String(other.id),
      }),
    },
  )

  expect(response.status).toBe(303)
  expect(response.headers.get('location')).toBe(`/posts/${post.id}`)
  expect(await post.comments).toMatchObject([{ body: 'A comment' }])
  expect(await other.comments).toEqual([])
})

test('a comment on a missing post returns 404', async () => {
  const response = await exports.default.fetch(`${origin}/posts/999/comments`, {
    method: 'POST',
    headers: { origin },
    body: new URLSearchParams({ body: 'Comment on a missing post' }),
  })

  expect(response.status).toBe(404)

  expect(
    await Comment.where({ body: 'Comment on a missing post' }).count(),
  ).toBe(0)
})

test('an empty comment shows the post again with the error', async () => {
  const post = await Post.create({ title: 'First post' })

  const response = await exports.default.fetch(
    `https://blog.test/posts/${post.id}/comments`,
    {
      method: 'POST',
      headers: { origin: 'https://blog.test', accept: 'text/html' },
      body: new URLSearchParams({ body: '' }),
    },
  )

  const page = await response.text()

  expect(response.status).toBe(422)
  expect(page).toContain('<h1>First post</h1>')
  expect(page).toContain('<p id="comment_body_error">Required</p>')
  expect(await post.comments).toEqual([])
})

test('an empty comment from a JSON client gets the errors as JSON', async () => {
  const post = await Post.create({ title: 'First post' })

  const response = await exports.default.fetch(
    `https://blog.test/posts/${post.id}/comments`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ body: '' }),
    },
  )

  expect(response.status).toBe(422)

  expect(await response.json()).toMatchObject({
    error: { fields: { body: ['Required'] } },
  })
})
