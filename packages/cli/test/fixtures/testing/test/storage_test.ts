import { beforeEach, describe, expect, test } from 'vitest'

const key = 'https://test.example/post'

beforeEach(async () => {
  expect((await Post.order('id')).map(({ title }) => title)).toEqual([
    'From migration',
  ])

  expect(await caches.default.match(key)).toBeUndefined()
})

test('a request leaves work for later', async () => {
  expect((await request.post('/later')).status).toBe(202)
  expect(await Post.count()).toBe(1)
})

test('the work of the test before does not reach this one', async () => {
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(await Post.count()).toBe(1)
})

let attempts = 0

test(
  'a retry starts with the migration rows and empty cache',
  { retry: 1 },
  async () => {
    await PostFactory.create()
    await caches.default.put(key, new Response('written by the attempt'))

    attempts += 1
    expect(attempts).toBe(2)
  },
)

describe.concurrent('tests that request concurrency', () => {
  test('one attempt keeps its own changes until it finishes', async () => {
    const post = await PostFactory.create()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(await Post.find(post.id)).toMatchObject({ title: post.title })
  })

  test.concurrent('the next attempt begins with clean storage', async () => {
    const post = await PostFactory.create()
    expect(await Post.count()).toBe(2)
    expect(await Post.find(post.id)).toMatchObject({ title: post.title })
  })
})
