export default routes((r) => {
  r.get('/echo', EchoController, 'show')
  r.post('/echo', EchoController, 'show')
  r.put('/echo', EchoController, 'show')
  r.patch('/echo', EchoController, 'show')
  r.delete('/echo', EchoController, 'show')

  r.post('/later', (c) => {
    c.executionCtx.waitUntil(
      new Promise((resolve) => setTimeout(resolve, 60)).then(() =>
        Post.create({ title: 'Later' }),
      ),
    )

    return c.body(null, 202)
  })
})
