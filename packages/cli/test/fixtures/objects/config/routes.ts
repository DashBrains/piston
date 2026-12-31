export default routes((r) => {
  r.get('/counters/:name', CountersController, 'show')
  r.post('/counters/:name', CountersController, 'increment')
  r.post('/counters/:name/queue', CountersController, 'queue')

  r.get('/stores/:name/columns', async (c) =>
    c.json(await Store.named(c.req.param('name')).columns()),
  )

  r.get('/errors/:kind', CountersController, 'fail')

  r.scope('/stores/:store', (r) => {
    r.inside(
      Store,
      (c) => Store.named(c.req.param('store')),
      (r) => {
        r.resources(ProductsController)
        r.post('/products/:id/restock', ProductsController, 'restock')
        r.post('/products/:id/restock-now', ProductsController, 'restockNow')
        r.get('/boom', ProductsController, 'boom')
      },
    )
  })
})
