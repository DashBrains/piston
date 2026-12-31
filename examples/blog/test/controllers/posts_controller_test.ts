import { expect, test } from 'vitest'

test.each(['/', '/posts'])(
  'GET %s lists published posts, newest first',
  async (path) => {
    const older = await Post.create({
      title: 'Older post',
      publishedAt: new Date('2026-12-29T12:00:00Z'),
    })

    const newer = await Post.create({
      title: 'Newer post',
      publishedAt: new Date('2026-12-30T12:00:00Z'),
    })

    await Post.create({ title: 'Draft post' })

    const response = await request.get(path)
    const page = await response.text()
    const newerLink = `href="/posts/${newer.id}">Newer post</a>`
    const olderLink = `href="/posts/${older.id}">Older post</a>`

    expect(response.status).toBe(200)

    expect(response.headers.get('content-type')).toBe(
      'text/html; charset=UTF-8',
    )

    expect(page).toContain('<title>Posts</title>')
    expect(page).toContain(newerLink)
    expect(page).toContain(olderLink)
    expect(page.indexOf(newerLink)).toBeLessThan(page.indexOf(olderLink))
    expect(page).not.toContain('Draft post')
  },
)

test('the new page shows a form for creating a post', async () => {
  const response = await request.get('/posts/new')
  const page = await response.text()

  expect(response.status).toBe(200)
  expect(page).toContain('<title>New post</title>')
  expect(page).toContain('<form action="/posts" method="post">')
  expect(page).toContain('<label for="post_title">Title</label>')
  expect(page).toContain('<label for="post_body">Body</label>')
  expect(page).toContain('name="publishedAt"')
  expect(page).not.toContain('name="_method"')
})

test('creating a post stores the form fields and redirects to the post', async () => {
  const response = await request.post('/posts', {
    title: 'New post',
    body: 'Post text',
    publishedAt: '2026-12-30T12:34:56',
  })

  const post = await Post.where({ title: 'New post' }).first()

  expect(post).toMatchObject({
    body: 'Post text',
    publishedAt: new Date('2026-12-30T12:34:56Z'),
  })

  assertRedirect(response, `/posts/${post?.id}`, 303)
})

test('the post page shows the post and its comments as escaped text', async () => {
  const script = '<script>Example</script>'
  const escaped = '&lt;script&gt;Example&lt;/script&gt;'
  const post = await Post.create({ title: script, body: `Post body ${script}` })
  await Comment.create({ postId: post.id, body: `Comment body ${script}` })

  const response = await request.get(`/posts/${post.id}`)
  const page = await response.text()

  expect(response.status).toBe(200)
  expect(page).toContain(`<title>${escaped}</title>`)
  expect(page).toContain(`<h1>${escaped}</h1>`)
  expect(page).toContain(`<p>Post body ${escaped}</p>`)
  expect(page).toContain(`<li>Comment body ${escaped}</li>`)
  expect(page).not.toContain('<script')
  expect(page).toContain(`href="/posts/${post.id}/edit"`)
  expect(page).toContain(`action="/posts/${post.id}" method="post"`)
  expect(page).toContain('name="_method" value="DELETE"')
  expect(page).toContain(`action="/posts/${post.id}/comments" method="post"`)
  expect(page).toContain('<label for="comment_body">Comment</label>')
})

test('the edit page fills the form with the saved post', async () => {
  const post = await Post.create({
    title: 'First post',
    body: 'Post text',
    publishedAt: new Date('2026-12-30T12:34:56Z'),
  })

  const response = await request.get(`/posts/${post.id}/edit`)

  const page = await response.text()

  expect(response.status).toBe(200)
  expect(page).toContain('<title>Edit First post</title>')
  expect(page).toContain(`<form action="/posts/${post.id}" method="post">`)
  expect(page).toContain('name="_method" value="PATCH"')
  expect(page).toContain('type="text" value="First post"')
  expect(page).toContain('>Post text</textarea>')
  expect(page).toContain('value="2026-12-30T12:34:56.000"')
})

test('an edit form updates the post and clears blank optional fields', async () => {
  const post = await Post.create({
    title: 'First post',
    body: 'Post text',
    publishedAt: new Date('2026-12-30T12:00:00Z'),
  })

  const response = await request.post(`/posts/${post.id}`, {
    _method: 'PATCH',
    title: 'Edited post',
    body: '',
    publishedAt: '',
  })

  assertRedirect(response, `/posts/${post.id}`, 303)

  expect(await Post.find(post.id)).toMatchObject({
    title: 'Edited post',
    body: null,
    publishedAt: null,
  })
})

test('a delete form removes the post and redirects to the index', async () => {
  const post = await Post.create({ title: 'First post' })
  await Comment.create({ postId: post.id, body: 'A comment' })

  const response = await request.post(`/posts/${post.id}`, {
    _method: 'DELETE',
  })

  assertRedirect(response, '/', 303)
  await expect(Post.find(post.id)).rejects.toThrow(RecordNotFound)
  expect(await Comment.where({ postId: post.id }).count()).toBe(0)
})

test('a missing post returns 404', async () => {
  const response = await request.json.get('/posts/999')

  expect(response.status).toBe(404)

  expect(await response.json()).toMatchObject({
    error: { code: 'record_not_found' },
  })
})

test('an invalid post from a JSON client returns its errors and creates no post', async () => {
  const response = await request.json.post('/posts', { title: 'a'.repeat(121) })

  await assertInvalid(response, 'title', 'Must have at most 120 characters')
  expect(await Post.count()).toBe(0)
})

test('an invalid post form comes back with what was typed', async () => {
  const response = await request.post('/posts', {
    title: 'a'.repeat(121),
    body: 'Typed text',
  })

  await assertInvalid(response, 'title', 'Must have at most 120 characters')
  const page = await response.text()

  expect(page).toContain('<title>New post</title>')
  expect(page).toContain(`value="${'a'.repeat(121)}"`)
  expect(page).toContain('Typed text</textarea>')

  expect(page).toContain(
    '<p id="post_title_error">Must have at most 120 characters</p>',
  )

  expect(await Post.count()).toBe(0)
})

test('an invalid edit form comes back and keeps the saved post', async () => {
  const post = await Post.create({ title: 'First post' })

  const response = await request.post(`/posts/${post.id}`, {
    _method: 'PATCH',
    title: 'a'.repeat(121),
  })

  await assertInvalid(response, 'title', 'Must have at most 120 characters')
  const page = await response.text()

  expect(page).toContain('<title>Edit First post</title>')

  expect(page).toContain(
    '<p id="post_title_error">Must have at most 120 characters</p>',
  )

  expect((await Post.find(post.id)).title).toBe('First post')
})

test('a browser sees the error page for a missing post and address', async () => {
  for (const path of ['/posts/999', '/nowhere']) {
    const response = await request.get(path)

    expect(response.status).toBe(404)

    const page = await response.text()
    expect(page).toContain('<h1>Not found.</h1>')
    expect(page).toContain('<a href="/">All posts</a>')
  }
})

test('a post form from another site returns 403 and creates no post', async () => {
  const response = await request.post(
    '/posts',
    { title: 'Cross-site form' },
    { headers: { origin: 'https://other.test' } },
  )

  expect(response.status).toBe(403)
  expect(await Post.where({ title: 'Cross-site form' }).count()).toBe(0)
})

test('the health route answers with plain text', async () => {
  const response = await request.get('/health')

  expect(response.status).toBe(200)
  expect(await response.text()).toBe('ok')
})
