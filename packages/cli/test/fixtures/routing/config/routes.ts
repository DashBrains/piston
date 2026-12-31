import { type Handler } from 'hono'

const method: Handler = (c) => c.text(c.req.method)

export default routes((r) => {
  r.use('/health', async (c, next) => {
    await next()
    c.header('x-middleware', 'ran')
  })

  r.get('/health', (c) => c.text('ok'))

  r.root(PostsController, 'index')
  r.resources(PostsController, (child) => child.resources(CommentsController))

  r.resources(BlogPostsController, (child) =>
    child.resources(CommentsController),
  )

  r.scope('/admin/:store', (r) => {
    r.use(async (c, next) => {
      await next()
      c.header('x-admin-store', c.req.param('store') ?? '')
    })

    r.resources(AdminProductsController, { path: 'products' }, (child) =>
      child.resources(CommentsController),
    )

    r.patch('/products/:id/archive', AdminProductsController, 'archive')
  })

  r.get('/article/:id', PostsController, 'show')
  r.post('/write', PostsController, 'create')
  r.put('/write', PostsController, 'edit')
  r.patch('/write', PostsController, 'edit')
  r.delete('/write', PostsController, 'destroy')

  r.get('/method', method)
  r.post('/method', method)
  r.patch('/method', method)
  r.put('/method', method)
  r.delete('/method', method)
})
