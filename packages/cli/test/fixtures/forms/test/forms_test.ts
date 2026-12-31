import { exports } from 'cloudflare:workers'
import { expect, test } from 'vitest'

function request(
  path: string,
  options: { method?: string; fields?: URLSearchParams; accept?: string } = {},
) {
  return exports.default.fetch(`https://app.test${path}`, {
    redirect: 'manual',
    method: options.method,
    headers: { accept: options.accept ?? 'text/html' },
    body: options.fields,
  })
}

function post(path: string, fields: Record<string, string>, accept?: string) {
  return request(path, {
    method: 'POST',
    fields: new URLSearchParams(fields),
    accept,
  })
}

test('a new model shows defaults and accessible field attributes', async () => {
  const response = await request('/posts/new')
  const page = await response.text()

  expect(response.status).toBe(200)
  expect(page).toContain('<label for="post_title">')

  expect(page).toMatch(
    /<input id="post_title" name="title" required="" type="text" value=""/,
  )

  expect(page).toContain('<p id="post_title_error" hidden=""></p>')

  expect(page).toMatch(
    /<input id="post_featured" name="featured" type="checkbox" value="true" checked=""/,
  )

  expect(page).toMatch(/name="views" type="number" value="0"/)
  expect(page).toMatch(/name="email" type="email"/)
  expect(page).toMatch(/name="score" type="number" step="any"/)
  expect(page).toMatch(/name="publishedAt" type="datetime-local" step="any"/)
})

test('two forms of the same class have different control and error IDs', async () => {
  const page = await (await request('/copies')).text()

  expect(page).toContain('<label for="post_title">')
  expect(page).toContain('<label for="post_2_title">')
  expect(page).toContain('id="post_2_title_error"')
})

test('failed create keeps raw text, escapes markup and runs only the missing hooks', async () => {
  const response = await post('/posts', {
    title: 'x',
    body: '\n<em>Typed text</em>',
    publishedAt: 'a date',
    token: 'private-value',
  })

  expect(response.status).toBe(422)
  expect(response.headers.get('content-type')).toContain('text/html')
  expect(response.headers.get('cache-control')).toBeNull()
  expect(response.headers.get('vary')).toBe('Accept')
  expect(response.headers.get('x-shared-hook')).toBe('1')
  expect(response.headers.get('x-new-hook')).toBe('after-create')

  const page = await response.text()

  expect(page).toContain(
    'aria-invalid="true" aria-describedby="post_title_error"',
  )

  expect(page).toContain('value="x"')
  expect(page).toContain('\n\n&lt;em&gt;Typed text&lt;/em&gt;</textarea>')
  expect(page).toContain('Published at: ')
  expect(page).toContain('value="a date"')
  expect(page).toContain('type="checkbox" value="true"/>')
  expect(page).not.toContain('private-value')
})

test('a database uniqueness failure returns to the form, including when the action caught it', async () => {
  await Post.create({ title: 'Taken' })

  for (const [path, status] of [
    ['/posts', 422],
    ['/posts?case=catch', 400],
  ] as const) {
    const response = await post(path, { title: 'Taken' })

    expect(response.status).toBe(status)

    expect(await response.text()).toContain(
      '<p id="post_title_error">Already taken</p>',
    )
  }
})

test('a caught invalid submission is available inside the action', async () => {
  const response = await post('/posts?case=catch', { title: 'X' })

  expect(response.status).toBe(400)
  expect(await response.text()).toContain('aria-describedby="post_title_error"')
})

test('JSON clients receive machine-readable field errors', async () => {
  const response = await post('/posts', { title: 'x' }, 'application/json')

  expect(response.status).toBe(422)
  expect(response.headers.get('vary')).toBe('Accept')

  expect(await response.json()).toMatchObject({
    error: { code: 'invalid_input', fields: { title: [expect.any(String)] } },
  })
})

test('edit reuses the form with record values and then merges only submitted fields', async () => {
  const post = await Post.create({
    title: 'Existing',
    body: 'Keep me',
    token: 'hidden-token',
    publishedAt: new Date('2026-12-15T15:00Z'),
    score: 1.25,
  })

  const path = `/posts/${post.id}`
  const original = await (await request(`${path}/edit`)).text()

  expect(original).toContain(
    'name="title" required="" type="text" value="Existing"',
  )

  expect(original).toContain('step="any" value="1.25"')
  expect(original).toContain('value="2026-12-15T15:00:00.000"')
  expect(original).not.toContain('hidden-token')

  const response = await request(path, {
    method: 'PATCH',
    fields: new URLSearchParams({ score: 'wrong' }),
  })

  const page = await response.text()

  expect(response.status).toBe(422)
  expect(page).toContain('value="Existing"')
  expect(page).toContain('>Keep me</textarea>')
  expect(page).toContain('value="wrong"')
  expect(page).not.toContain('checked=')
})

test('a failure of a different record or model does not render the form', async () => {
  const first = await Post.create({ title: 'First' })
  const other = await Post.create({ title: 'Other' })

  const wrongRecord = await request(
    `/posts/${first.id}?case=other-record&other=${other.id}`,
    {
      method: 'PATCH',
      fields: new URLSearchParams({ title: 'First' }),
    },
  )

  const wrongModel = await post('/posts?case=other-model', { title: 'Third' })

  for (const response of [wrongRecord, wrongModel]) {
    expect(response.status).toBe(422)

    expect(await response.text()).toContain('Some fields are not valid.')
  }
})

test('a save failure belongs to the same record loaded by edit', async () => {
  const post = await Post.create({ title: 'Original title' })
  await Post.create({ title: 'Taken by another post' })

  for (const [suffix, status] of [
    ['', 422],
    ['?case=catch', 400],
  ] as const) {
    const response = await request(`/posts/${post.id}${suffix}`, {
      method: 'PATCH',
      fields: new URLSearchParams({ title: 'Taken by another post' }),
    })

    const page = await response.text()

    expect(response.status).toBe(status)
    expect(page).toContain('value="Taken by another post"')
    expect(page).toContain('<p id="post_title_error">Already taken</p>')
  }
})

test('an override of rescue may use the submitted errors or delegate to the default', async () => {
  const path = '/posts/42/comments'
  const response = await post(path, { body: 'x', postId: 'bad' })
  const page = await response.text()

  expect(response.status).toBe(422)
  expect(page).toContain('id="comment_body"')
  expect(page).toContain('id="post_body"')
  expect(page).toContain('aria-describedby="comment_body_error"')
  expect(page).not.toContain('aria-describedby="post_body_error"')

  const custom = await post(`${path}?case=rescue`, { body: 'x' })

  expect(custom.status).toBe(409)
  expect(await custom.text()).toMatch(/.+/)
})

test('replacement hooks and pages keep their own answers', async () => {
  for (const [scenario, status, text] of [
    ['hook', 403, 'Stopped'],
    ['redirect', 303, ''],
    ['error', 429, 'Wait.'],
    ['status', 409, 'post_title'],
    ['unused', 422, 'Some fields are not valid.'],
    ['wrong-form', 422, 'Some fields are not valid.'],
    ['plain', 422, 'Some fields are not valid.'],
    ['unpermitted-error', 422, 'Some fields are not valid.'],
  ] as const) {
    const response = await post(`/posts?case=${scenario}`, { title: 'x' })

    expect(response.status, scenario).toBe(status)
    expect(response.headers.get('cache-control'), scenario).toBeNull()

    if (scenario === 'status') {
      expect(response.headers.get('vary')).toBe('Cookie, Accept')
    }

    expect(await response.text(), scenario).toContain(text)
  }
})

test('a form that the action reads in two calls keeps both parts', async () => {
  await Post.create({ title: 'Taken title' })

  const response = await post('/posts?case=two-calls', {
    title: 'Taken title',
    body: 'Typed text',
  })

  const page = await response.text()

  expect(response.status).toBe(422)
  expect(page).toContain('<p id="post_title_error">Already taken</p>')
  expect(page).toContain('Typed text</textarea>')
})

test('a hook that refused the action also guards the page of its form', async () => {
  const record = await Post.create({ title: 'Secret title' })

  const response = await request(`/posts/${record.id}?case=pin`, {
    method: 'PATCH',
    fields: new URLSearchParams({ pin: 'x', title: 'Other' }),
  })

  expect(response.status).toBe(422)
  expect(await response.text()).not.toContain('Secret title')
  expect(response.headers.get('x-edit')).toBeNull()
})

test('a failed form and redirect work inside a scoped resource with custom path', async () => {
  class AdminPostsController extends Controller {
    new() {
      this.c.header('x-store', this.params.store)

      return this.render(PostsForm, { form: this.form(Post) })
    }

    async create() {
      const input = await this.params.permit(Post, 'title', 'body')
      const post = await Post.create(input)

      return this.redirect(
        pathTo(AdminPostsController, 'edit', this.params.store, post.id),
      )
    }

    async edit() {
      this.c.header('x-store', this.params.store)
      const post = await Post.find(this.params.id)

      return this.render(PostsForm, { form: this.form(post) })
    }

    async update() {
      const post = await Post.find(this.params.id)
      await post.update(await this.params.permit(post, 'title', 'body'))

      return this.redirect(
        pathTo(AdminPostsController, 'edit', this.params.store, post.id),
      )
    }
  }

  const app = routes((r) => {
    r.scope('/admin/:store', (r) => {
      r.resources(AdminPostsController, { path: 'posts' })
    })
  })

  const failedCreate = await app.request('https://app.test/admin/acme/posts', {
    method: 'POST',
    headers: { accept: 'text/html', origin: 'https://app.test' },
    body: new URLSearchParams({ title: 'x' }),
  })

  expect(failedCreate.status).toBe(422)
  expect(failedCreate.headers.get('x-store')).toBe('acme')
  expect(await failedCreate.text()).toContain('aria-invalid="true"')

  const created = await app.request('https://app.test/admin/acme/posts', {
    method: 'POST',
    headers: { accept: 'text/html', origin: 'https://app.test' },
    body: new URLSearchParams({ title: 'Scoped post' }),
  })

  expect(created.status).toBe(303)
  const location = created.headers.get('location') ?? ''
  expect(location).toMatch(/^\/admin\/acme\/posts\/\d+\/edit$/)

  const editPath = location.replace(/\/edit$/, '')

  const failedUpdate = await app.request(`https://app.test${editPath}`, {
    method: 'PATCH',
    headers: { accept: 'text/html', origin: 'https://app.test' },
    body: new URLSearchParams({ title: 'x' }),
  })

  expect(failedUpdate.status).toBe(422)
  expect(failedUpdate.headers.get('x-store')).toBe('acme')
  expect(await failedUpdate.text()).toContain('value="x"')
})
