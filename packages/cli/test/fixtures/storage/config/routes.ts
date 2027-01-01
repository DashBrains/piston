export default routes((r) => {
  r.use(publicFiles('/media'))

  r.get('/blobs/:key', BlobsController, 'show')
  r.put('/blobs/:key', BlobsController, 'update')

  r.resources(InvoicesController)
  r.get('/invoices/:id/note-url', InvoicesController, 'noteURL')
  r.get('/invoices/:id/download', InvoicesController, 'download')
  r.post('/invoices/:id/download-note', InvoicesController, 'downloadNote')

  r.scope('/galleries/:gallery', (r) => {
    r.inside(
      Gallery,
      (c) => Gallery.findBy({ name: c.req.param('gallery') }),
      (r) => {
        r.channel('/photos/live', PhotoChannel)
        r.post('/photos', PhotosController, 'create')
        r.get('/photos/:id', PhotosController, 'show')
        r.delete('/photos/:id', PhotosController, 'destroy')
      },
    )
  })
})
