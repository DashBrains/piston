import { exports } from 'cloudflare:workers'
import { beforeEach, expect, test } from 'vitest'
import { errorsOf, form, json, readParams } from './support/request.js'

const valid = 'title=First&email=Ada@Example.com'

let author: Author

beforeEach(async () => {
  author = await Author.create({ name: 'Ada' })
})

function createPost() {
  return Post.create({
    title: 'First',
    email: 'ada@example.com',
    body: 'Text',
    views: 3,
    authorId: author.id,
  })
}

test('an action creates a record from the request', async () => {
  const response = await exports.default.fetch(
    `https://app.test/?${valid}&authorId=${author.id}&views=9`,
  )

  expect(await response.json()).toMatchObject({
    title: 'First',
    email: 'ada@example.com',
    authorId: author.id,
    views: 0,
  })
})

test('a class gives typed values for create()', async () => {
  const input = await readParams(
    (params) =>
      params.permit(
        Post,
        'title',
        'email',
        'body',
        'status',
        'views',
        'score',
        'featured',
        'publishedAt',
        'authorId',
        'editorId',
      ),
    '/',
    form(
      `${valid}&body=&status=published&views=2&score=1.5&featured=on&publishedAt=2026-12-30&authorId=${author.id}&editorId=`,
    ),
  )

  expect(input).toEqual({
    title: 'First',
    email: 'ada@example.com',
    body: null,
    status: 'published',
    views: 2,
    score: 1.5,
    featured: true,
    publishedAt: new Date('2026-12-30'),
    authorId: author.id,
    editorId: null,
  })

  expect(await Post.create(input)).toMatchObject(input)
})

test('a class requires what a new record requires', async () => {
  const read = (init: RequestInit) =>
    readParams(
      (params) =>
        params.permit(Post, 'title', 'email', 'views', 'body', 'authorId'),
      '/',
      init,
    )

  const missing = {
    title: ['Required'],
    email: ['Required'],
    authorId: ['Required'],
  }

  expect(await errorsOf(read({ method: 'POST' }))).toEqual(missing)

  expect(
    await errorsOf(read(json({ title: null, email: null, views: null }))),
  ).toEqual({ ...missing, views: ['Required'] })
})

test('a class leaves out a field that the request does not have', async () => {
  const input = await readParams(
    (params) => params.permit(Post, 'title', 'body', 'views'),
    '/?title=First&views=',
  )

  expect(Object.keys(input)).toEqual(['title'])
})

test('every rule of a field applies', async () => {
  const read = (path: string) =>
    readParams(
      (params) => params.permit(Post, 'title', 'email', 'status', 'views'),
      path,
    )

  const errors = await errorsOf(
    read(`/?title=${'a'.repeat(21)}&email=ada&status=gone&views=many`),
  )

  expect(errors).toEqual({
    title: ['Must have at most 20 characters'],
    email: ['Must be an email address'],
    status: ['Must be one of: draft, published'],
    views: ['Must be a number'],
  })
})

test('a required text field refuses blank text, unless it allows an empty one', async () => {
  class Note extends ApplicationModel.fields({
    title: string().required(),
    body: string().required({ allowEmpty: true }).default('Draft'),
    label: string().required().default('New'),
  }) {}

  const post = await createPost()

  const refused = [
    readParams((params) => params.permit(Note, 'title'), '/?title=+'),
    readParams((params) => params.permit(post, 'title'), '/?title='),
  ]

  for (const input of refused) {
    expect(await errorsOf(input)).toEqual({ title: ['Required'] })
  }

  // A cleared field is not a field left out, which would get its default.
  const read = (query: string) =>
    readParams((params) => params.permit(Note, 'body', 'label'), query)

  expect(await read('/?body=')).toEqual({ body: '' })
  expect(await errorsOf(read('/?label='))).toEqual({ label: ['Required'] })
})

test('a record takes only what the request sends', async () => {
  const post = await createPost()

  const input = await readParams(
    (params) =>
      params.permit(post, 'title', 'email', 'body', 'views', 'authorId'),
    '/',
    form('title=Second'),
  )

  expect(Object.keys(input)).toEqual(['title'])
  await post.update(input)

  expect(await Post.find(post.id)).toMatchObject({
    title: 'Second',
    body: 'Text',
    views: 3,
    authorId: author.id,
  })
})

test('a record can clear a field that is not required', async () => {
  const post = await createPost()

  const input = await readParams(
    (params) => params.permit(post, 'body', 'editorId'),
    '/?body=&editorId=',
  )

  expect(input).toEqual({ body: null, editorId: null })
  await post.update(input)
  expect((await post.reload()).body).toBeNull()
})

test('a record rejects an empty or null value of a required field', async () => {
  const post = await createPost()

  expect(
    await errorsOf(
      readParams((params) => params.permit(post, 'views'), '/?views='),
    ),
  ).toEqual({ views: ['Required'] })

  expect(
    await errorsOf(
      readParams(
        (params) => params.permit(post, 'title', 'views'),
        '/',
        json({ title: null, views: null }),
      ),
    ),
  ).toEqual({ title: ['Required'], views: ['Required'] })
})

test('a field that the action did not list is dropped', async () => {
  const post = await createPost()
  const init = json({ title: 'A', status: 'published', id: 9, _method: 'put' })

  for (const model of [Post, post]) {
    expect(
      await readParams(
        (params) =>
          model instanceof Post
            ? params.permit(model, 'title')
            : params.permit(model, 'title'),
        '/',
        init,
      ),
    ).toEqual({ title: 'A' })
  }
})

test('the path gives a foreign key that the body cannot change', async () => {
  expect(
    await readParams(
      (params) => params.permit(Post, 'authorId'),
      '/authors/7',
      {
        route: '/authors/:authorId',
        ...json({ authorId: 8 }),
      },
    ),
  ).toEqual({ authorId: 7 })
})

test('a field that the model does not have throws', () => {
  expect(() => Post['~input'](['id'])).toThrow('Post has no field named id.')
})
