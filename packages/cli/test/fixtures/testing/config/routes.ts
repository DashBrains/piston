export default routes((r) => {
  r.post('/later', (c) => {
    c.executionCtx.waitUntil(
      new Promise((resolve) => setTimeout(resolve, 60)).then(() =>
        Post.create({ title: 'Later' }),
      ),
    )

    return c.body(null, 202)
  })
})
