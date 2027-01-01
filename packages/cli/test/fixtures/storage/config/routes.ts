export default routes((r) => {
  r.get('/blobs/:key', BlobsController, 'show')
  r.put('/blobs/:key', BlobsController, 'update')
})
