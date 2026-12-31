import { exports } from 'cloudflare:workers'
import { expect, test } from 'vitest'

const request = (path: string, init?: RequestInit): Promise<Response> =>
  exports.default.fetch(`https://app.test${path}`, init)

test('inline Hono handlers, middleware and the root route answer requests', async () => {
  const health = await request('/health')

  expect(await health.text()).toBe('ok')
  expect(health.headers.get('x-middleware')).toBe('ran')
  expect(await (await request('/')).json()).toEqual({ action: 'index' })
})

test.each([
  ['GET', '/article/5', 'show'],
  ['POST', '/write', 'create'],
  ['PUT', '/write', 'edit'],
  ['PATCH', '/write', 'edit'],
])(
  '%s %s can map a controller action directly',
  async (method, url, action) => {
    const response = await request(url, {
      method,
      headers: { origin: 'https://app.test' },
    })

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ action })
  },
)

test.each([
  ['/posts', { action: 'index' }],
  ['/posts/new', { action: 'new' }],
  ['/posts/5', { action: 'show', id: '5' }],
  ['/posts/5/edit', { action: 'edit', id: '5' }],
  ['/blog_posts', { path: '/blog_posts' }],
])('GET %s answers from the resource action', async (path, data) => {
  const response = await request(path)

  expect(response.status).toBe(200)
  expect(await response.json()).toEqual(data)
})

test.each(['PATCH', 'PUT'])('resources map update to %s', async (method) => {
  const response = await request('/posts/5', {
    method,
    headers: { origin: 'https://app.test' },
    body: new URLSearchParams({ title: 'Updated' }),
  })

  expect(await response.json()).toEqual({ method, titles: ['Updated'] })
})

test.each(['/posts/5', '/write'])('DELETE %s answers 204', async (path) => {
  const response = await request(path, {
    method: 'DELETE',
    headers: { origin: 'https://app.test' },
  })

  expect(response.status).toBe(204)
  expect(await response.text()).toBe('')
})

test.each([
  ['', 201],
  ['?answer=empty', 204],
  ['?answer=empty-custom', 202],
  ['?answer=accepted', 202],
  ['?answer=response', 200],
])(
  'the resource create action at /posts%s answers %s',
  async (query, status) => {
    const response = await request(`/posts${query}`, {
      method: 'POST',
      headers: { origin: 'https://app.test' },
    })

    expect(response.status).toBe(status)
  },
)

test('resources draw only defined resource actions', async () => {
  expect((await request('/blog_posts/new')).status).toBe(404)
  expect((await request('/posts/extra/edit/extra')).status).toBe(404)
  expect((await request('/posts/3/comments')).status).toBe(404)

  class EmptyController extends Controller {
    extra(): void {}
  }

  expect(() => routes((r) => r.resources(EmptyController))).toThrow(
    'EmptyController defines no resource actions.',
  )
})

test('nested collection and member routes use the singular parent name', async () => {
  const create = await request('/posts/3/comments', {
    method: 'POST',
    headers: { origin: 'https://app.test' },
  })

  expect(create.status).toBe(201)
  expect(await create.json()).toEqual({ postId: '3' })

  expect(await (await request('/posts/3/comments/4')).json()).toEqual({
    postId: '3',
    id: '4',
  })

  expect(await (await request('/blog_posts/3/comments/4')).json()).toEqual({
    blogPostId: '3',
    id: '4',
  })
})

test.each([
  ['StoriesController', 'stories', 'storyId'],
  ['BoxesController', 'boxes', 'boxId'],
  ['WishesController', 'wishes', 'wishId'],
  ['AddressesController', 'addresses', 'addressId'],
  ['QuizzesController', 'quizzes', 'quizId'],
  ['MoviesController', 'movies', 'movieId'],
  ['PeopleController', 'people', 'personId'],
  ['AdoptedChildrenController', 'adopted_children', 'adoptedChildId'],
  ['MiceController', 'mice', 'mouseId'],
  ['NewsController', 'news', 'newsId'],
  ['CachesController', 'caches', 'cacheId'],
  ['BonusesController', 'bonuses', 'bonusId'],
])('%s uses %s with a nested %s parameter', async (name, path, key) => {
  class RepliesController extends CommentsController {}

  const parent = class extends Controller {
    index(): void {}
  }

  Object.defineProperty(parent, 'name', { value: name })

  const app = routes((r) =>
    r.resources(parent, (child) => child.resources(RepliesController)),
  )

  expect(await (await app.request(`/${path}/5/replies/8`)).json()).toEqual({
    [key]: '5',
    id: '8',
  })
})

test('pathTo uses the first route and encodes values in path order', () => {
  expect(pathTo(PostsController, 'index')).toBe('/')
  expect(pathTo(PostsController, 'show', 5)).toBe('/posts/5')
  expect(pathTo(CommentsController, 'create', 5)).toBe('/posts/5/comments')

  expect(pathTo(CommentsController, 'show', 'a/b', 'x y?#')).toBe(
    '/posts/a%2Fb/comments/x%20y%3F%23',
  )
})

test('pathTo reports an undrawn action and the wrong number of values', () => {
  expect(() => pathTo(PostsController, 'extra')).toThrow(
    'No route for PostsController.extra.',
  )

  expect(() => pathTo(CommentsController, 'show', 5)).toThrow(
    'expects 2 path values, but got 1',
  )

  expect(() => pathTo(PostsController, 'show', 5, 6)).toThrow(
    'expects 1 path value, but got 2',
  )
})

test('pathTo accepts a Hono path with a named constraint', () => {
  class QuotesController extends Controller {
    show(): void {}
  }

  routes((r) => r.get('/quotes/:id{[0-9]{2}}', QuotesController, 'show'))
  expect(pathTo(QuotesController, 'show', 42)).toBe('/quotes/42')
})

test.each(['', '.', '..'])(
  'pathTo refuses the value "%s", which leads to another path',
  (value) => {
    expect(() => pathTo(CommentsController, 'show', value, 7)).toThrow(
      `cannot hold the path value "${value}"`,
    )
  },
)

test('drawing the routes again replaces the paths of a controller', () => {
  class PagesController extends Controller {
    about(): void {}
  }

  routes((r) => r.get('/old', PagesController, 'about'))
  routes((r) => r.get('/new', PagesController, 'about'))

  expect(pathTo(PagesController, 'about')).toBe('/new')
})

test('an empty path inside a resource is the path of its parent', () => {
  class SummariesController extends Controller {
    show(): void {}
  }

  class ReportsController extends Controller {
    index(): void {}
  }

  routes((r) =>
    r.resources(ReportsController, (child) =>
      child.get('', SummariesController, 'show'),
    ),
  )

  expect(pathTo(SummariesController, 'show', 5)).toBe('/reports/5')
})
