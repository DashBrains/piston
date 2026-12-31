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

test('scope prefixes resources with custom path, nested resources, verbs and middleware', async () => {
  const index = await request('/admin/acme/products')

  expect(index.status).toBe(200)
  expect(index.headers.get('x-admin-store')).toBe('acme')

  expect(await index.json()).toEqual({
    store: 'acme',
    action: 'index',
    path: '/admin/acme/products',
  })

  expect((await request('/posts')).headers.get('x-admin-store')).toBeNull()

  const nested = await request('/admin/acme/products/5/comments/8')

  expect(nested.status).toBe(200)
  expect(nested.headers.get('x-admin-store')).toBe('acme')

  expect(await nested.json()).toEqual({
    store: 'acme',
    productId: '5',
    id: '8',
  })

  const archive = await request('/admin/acme/products/5/archive', {
    method: 'PATCH',
    headers: { origin: 'https://app.test' },
  })

  expect(archive.status).toBe(200)
  expect(archive.headers.get('x-admin-store')).toBe('acme')

  expect(await archive.json()).toEqual({
    store: 'acme',
    id: '5',
    action: 'archive',
  })

  const redirect = await request('/admin/acme/products?redirect=1', {
    method: 'POST',
    headers: { origin: 'https://app.test' },
    redirect: 'manual',
  })

  expect(redirect.status).toBe(303)
  expect(redirect.headers.get('location')).toBe('/admin/acme/products/1')
  expect(redirect.headers.get('x-admin-store')).toBe('acme')
})

test('scope works with root, nested scopes, resources blocks and scoped middleware', async () => {
  class DashboardController extends Controller {
    index() {
      return { store: this.params.store, page: 'dashboard' }
    }
  }

  class SettingsController extends Controller {
    show() {
      return { store: this.params.store, section: 'settings' }
    }
  }

  class ArticlesController extends Controller {
    index() {
      return { store: this.params.store }
    }
  }

  class VariantsController extends Controller {
    show() {
      return this.c.req.param()
    }
  }

  const app = routes((r) => {
    r.get('/admin', (c) => c.text('admin'))
    r.get('/admin-other', (c) => c.text('admin-other'))
    r.get('/public', (c) => c.text('public'))

    r.scope('/admin/:store', (r) => {
      r.use(async (c, next) => {
        await next()
        c.header('x-scope', c.req.param('store') ?? '')
      })

      r.use('/v2/settings', async (c, next) => {
        await next()
        c.header('x-settings', '1')
      })

      r.root(DashboardController, 'index')

      r.scope('v2', (r) => {
        r.get('/settings', SettingsController, 'show')
      })

      r.resources(ArticlesController, { path: 'blog-posts' }, (r) => {
        r.scope('/catalog', (r) => {
          r.resources(VariantsController, { path: '/variants' })
        })
      })
    })
  })

  const root = await app.request('/admin/acme')
  expect(root.status).toBe(200)
  expect(root.headers.get('x-scope')).toBe('acme')
  expect(await root.json()).toEqual({ store: 'acme', page: 'dashboard' })

  const settings = await app.request('/admin/acme/v2/settings')
  expect(settings.status).toBe(200)
  expect(settings.headers.get('x-scope')).toBe('acme')
  expect(settings.headers.get('x-settings')).toBe('1')
  expect(await settings.json()).toEqual({ store: 'acme', section: 'settings' })

  const variant = await app.request(
    '/admin/acme/blog-posts/5/catalog/variants/9',
  )

  expect(variant.status).toBe(200)
  expect(variant.headers.get('x-scope')).toBe('acme')

  expect(await variant.json()).toEqual({
    store: 'acme',
    blogPostId: '5',
    id: '9',
  })

  for (const outside of ['/admin', '/admin-other', '/public']) {
    const response = await app.request(outside)
    expect(response.status).toBe(200)
    expect(response.headers.get('x-scope')).toBeNull()
  }

  expect(pathTo(DashboardController, 'index', 'acme')).toBe('/admin/acme')

  expect(pathTo(SettingsController, 'show', 'acme')).toBe(
    '/admin/acme/v2/settings',
  )

  expect(pathTo(VariantsController, 'show', 'acme', 5, 9)).toBe(
    '/admin/acme/blog-posts/5/catalog/variants/9',
  )
})

test('pathTo builds scoped paths with values in path order', () => {
  expect(pathTo(AdminProductsController, 'index', 'acme')).toBe(
    '/admin/acme/products',
  )

  expect(pathTo(AdminProductsController, 'show', 'acme', 5)).toBe(
    '/admin/acme/products/5',
  )

  expect(pathTo(AdminProductsController, 'archive', 'acme', 5)).toBe(
    '/admin/acme/products/5/archive',
  )
})

test('resources with empty options keeps the class name', async () => {
  class StoreItemsController extends Controller {
    index() {
      return { ok: true }
    }
  }

  const app = routes((r) => {
    r.resources(StoreItemsController, {})
  })

  expect(await (await app.request('/store_items')).json()).toEqual({ ok: true })
  expect(pathTo(StoreItemsController, 'index')).toBe('/store_items')
})

test.each([
  ['', 'cannot be empty'],
  ['   ', 'cannot be empty'],
  ['/', 'cannot be empty'],
  ['///', 'cannot be empty'],
  ['/admin/', 'cannot end with "/"'],
  ['admin/', 'cannot end with "/"'],
  ['//admin', 'cannot contain empty segments'],
  ['/admin//store', 'cannot contain empty segments'],
  ['/admin/*', 'cannot contain spaces'],
  ['/admin*', 'cannot contain spaces'],
  ['/admin/:store?', 'cannot contain spaces'],
  ['/admin?mode=list', 'cannot contain spaces'],
  ['/admin/.', 'cannot contain "."'],
  ['/admin/..', 'cannot contain "."'],
  ['/admin bad', 'cannot contain spaces'],
  ['/admin#top', 'cannot contain spaces'],
])('scope refuses invalid path %j', (badPath, message) => {
  expect(() => routes((r) => r.scope(badPath, () => {}))).toThrow(message)
})

test.each([
  ['', 'must be a plain word'],
  ['   ', 'must be a plain word'],
  ['/', 'must be a plain word'],
  ['products/', 'must be a single segment'],
  ['admin/products', 'must be a single segment'],
  ['//products', 'must be a single segment'],
  [':products', 'must be a plain word'],
  ['*', 'must be a plain word'],
  ['..', 'must be a plain word'],
  ['products?a=1', 'must be a plain word'],
  ['my products', 'must be a plain word'],
  ['foo{bar}', 'must be a plain word'],
  ['---', 'must be a plain word'],
])('resources refuses invalid path option %j', (badPath, message) => {
  class InvalidPathController extends Controller {
    index(): void {}
  }

  expect(() =>
    routes((r) => r.resources(InvalidPathController, { path: badPath })),
  ).toThrow(message)
})

test('RouteNotFound works inside scopes and uses ApplicationController.rescue', async () => {
  const missing = await request('/admin/acme/missing')
  expect(missing.status).toBe(404)
  expect(missing.headers.get('x-admin-store')).toBe('acme')

  class ApplicationController extends Controller {
    override rescue(error: unknown) {
      if (error instanceof RouteNotFound) {
        return this.json({ rescued: 'not_found' }, 404)
      }

      return super.rescue(error)
    }
  }

  class ScopedOnlyController extends ApplicationController {
    index() {
      return { ok: true }
    }
  }

  const app = routes((r) => {
    r.scope('/admin/:store', (r) => {
      r.resources(ScopedOnlyController, { path: 'items' })
    })
  })

  const notFound = await app.request('/admin/acme/unknown')
  expect(notFound.status).toBe(404)
  expect(await notFound.json()).toEqual({ rescued: 'not_found' })
})

test('a private helper method on a controller is not drawn as a resource route', async () => {
  class ScopedLookupController extends Controller {
    index() {
      return { store: this.params.store, items: [this.findProduct()] }
    }

    private findProduct() {
      return 'secret'
    }
  }

  const app = routes((r) => {
    r.scope('/admin/:store', (r) => {
      r.resources(ScopedLookupController, { path: 'products' })
    })
  })

  expect(await (await app.request('/admin/acme/products')).json()).toEqual({
    store: 'acme',
    items: ['secret'],
  })

  expect((await app.request('/admin/acme/products/findProduct')).status).toBe(
    404,
  )
})

test('a route with two parameters of the same name is refused', () => {
  expect(() =>
    routes((r) => {
      r.scope('/shops/:id', (r) => r.resources(AdminProductsController))
    }),
  ).toThrow('two parameters named :id')
})

test('a scope accepts a constraint with any pattern', async () => {
  class RegionsController extends Controller {
    index() {
      return { region: this.params.region }
    }
  }

  const app = routes((r) => {
    r.scope('/in/:region{[a-z ?]{2,9}}', (r) =>
      r.root(RegionsController, 'index'),
    )
  })

  const response = await app.request('/in/new%20york')
  expect(await response.json()).toEqual({ region: 'new york' })
  expect((await app.request('/in/7')).status).toBe(404)
})
