import { expect, test } from 'vitest'

test('a comment form adds a comment to the post in the URL and redirects back', async () => {
  const post = await Post.create({ title: 'First post' })
  const other = await Post.create({ title: 'Another post' })

  const response = await request.post(`/posts/${post.id}/comments`, {
    body: 'A comment',
    postId: other.id,
  })

  assertRedirect(response, `/posts/${post.id}`, 303)
  const comments = await post.comments
  expect(comments).toMatchObject([{ body: 'A comment' }])
  expect(await other.comments).toEqual([])
  assertEnqueued(NotifyAuthorJob, { commentId: comments[0].id })
})

test('a comment on a missing post returns 404', async () => {
  const response = await request.post('/posts/999/comments', {
    body: 'Comment on a missing post',
  })

  expect(response.status).toBe(404)

  expect(
    await Comment.where({ body: 'Comment on a missing post' }).count(),
  ).toBe(0)

  assertNotEnqueued(NotifyAuthorJob)
})

test('an empty comment shows the post again with the error', async () => {
  const post = await Post.create({ title: 'First post' })

  const response = await request.post(`/posts/${post.id}/comments`, {
    body: '',
  })

  await assertInvalid(response, 'body', 'Required')
  const page = await response.text()

  expect(page).toContain('<h1>First post</h1>')
  expect(page).toContain('<p id="comment_body_error">Required</p>')
  expect(await post.comments).toEqual([])
  assertNotEnqueued(NotifyAuthorJob)
})

test('an empty comment from a JSON client gets the errors as JSON', async () => {
  const post = await Post.create({ title: 'First post' })

  const response = await request.json.post(`/posts/${post.id}/comments`, {
    body: '',
  })

  await assertInvalid(response, 'body', 'Required')
  assertNotEnqueued(NotifyAuthorJob)
})
