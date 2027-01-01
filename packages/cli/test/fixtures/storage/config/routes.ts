export default routes((r) => {
  r.get('/blobs/:key', BlobsController, 'show')
  r.put('/blobs/:key', BlobsController, 'update')

  r.resources(InvoicesController)
  r.get('/invoices/:id/download', InvoicesController, 'download')

  r.scope('/galleries/:gallery', (r) => {
    r.inside(
      Gallery,
      (c) => Gallery.findBy({ name: c.req.param('gallery') }),
      (r) => {
        r.post('/photos', PhotosController, 'create')
        r.get('/photos/:id', PhotosController, 'show')
      },
    )
  })
})
