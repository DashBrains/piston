import { type Handler } from 'hono'

const echo: Handler = async (c) => {
  const { req } = c
  const type = req.header('content-type')
  let body: unknown

  if (type?.startsWith('application/json')) {
    body = await req.json()
  } else if (type) {
    const fields = await req.formData()

    body = await Promise.all(
      Array.from(fields, async ([name, value]) => [
        name,
        typeof value === 'string'
          ? value
          : { name: value.name, type: value.type, text: await value.text() },
      ]),
    )
  }

  return c.json({
    host: new URL(req.url).host,
    query: [...new URL(req.url).searchParams],
    method: req.method,
    accept: req.header('accept'),
    origin: req.header('origin'),
    label: req.header('x-label'),
    type,
    body,
  })
}

export default routes((r) => {
  r.resources(PostsController, (nested) => nested.resources(CommentsController))
  r.resources(SessionsController)
  r.resources(ProfilesController)
  r.get('/copies', PostsController, 'copies')
  r.get('/request-echo', echo)
  r.post('/request-echo', echo)
  r.put('/request-echo', echo)
  r.patch('/request-echo', echo)
  r.delete('/request-echo', echo)

  r.get('/request-redirect', (c) =>
    c.redirect(c.req.query('to') ?? '/request-echo', 307),
  )

  r.get('/request-errors', (c) =>
    c.html(
      '<p id="message">Choose &quot;red&quot; &amp; <b>green</b>.</p>' +
        '<select name="paint&amp;trim" aria-invalid="true" aria-describedby="missing message"></select>' +
        '<textarea name="broken" aria-invalid="true" aria-describedby="missing"></textarea>' +
        '<input name="untouched" aria-describedby="message">',
      422,
    ),
  )
})
