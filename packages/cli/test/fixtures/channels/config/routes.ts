export default routes((r) => {
  r.use('/rooms/*', async (c, next) => {
    c.header('set-cookie', 'outer=1', { append: true })
    await next()
  })

  r.scope('/rooms/:id', (r) => {
    r.inside(
      Room,
      (c) => Room.named(c.req.param('id')),
      (r) => {
        r.use(async (c, next) => {
          c.set('roomUser', c.req.header('x-user'))
          await next()
          c.header('set-cookie', 'inside=1', { append: true })
        })

        r.channel('/live', RoomChannel)
        r.channel('/cookie', CookieChannel)
      },
    )
  })
})
