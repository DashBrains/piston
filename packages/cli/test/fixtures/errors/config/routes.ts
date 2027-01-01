import { HTTPException } from 'hono/http-exception'

export default routes((r) => {
  r.use(async (c, next) => {
    c.header('cache-control', 'public, max-age=1000')
    c.header('vary', 'Origin')
    await next()
  })

  r.use('/middleware', () => {
    throw new PlanLimitReached('middleware')
  })

  r.use('/late-failure', async (c, next) => {
    c.header('x-middleware', 'kept')
    await next()
    throw new Error('Failed after the answer.')
  })

  r.get('/late-failure', (c) =>
    c.body('Report', 200, {
      etag: '"report"',
      'content-encoding': 'identity',
      'content-disposition': 'attachment; filename="report.csv"',
    }),
  )

  r.get('/compressed', () => {
    const body = new Blob(['Compressed once'])
      .stream()
      .pipeThrough(new CompressionStream('gzip'))

    return new Response(body, {
      encodeBody: 'manual',
      headers: { 'content-encoding': 'gzip' },
    })
  })

  r.root(AccountsController, 'show')
  r.get('/plan/:plan', AccountsController, 'plan')
  r.get('/hook', AccountsController, 'hookError')
  r.get('/view', AccountsController, 'viewError')
  r.get('/invalid', AccountsController, 'invalid')
  r.get('/bad-rescue', AccountsController, 'badRescue')
  r.get('/crash', AccountsController, 'crash')
  r.get('/thrown-value', AccountsController, 'thrownValue')
  r.get('/billing', BillingController, 'unavailable')
  r.get('/plain', PlainController, 'badQuery')
  r.get('/broken-layout', BrokenLayoutController, 'limit')
  r.get('/broken-page', BrokenPageController, 'limit')
  r.post('/account', AccountsController, 'show')

  r.get('/handler', () => {
    throw new PlanLimitReached('handler')
  })

  r.get('/handler-value', () => {
    throw 42
  })

  r.get('/http', (c) => {
    c.header('x-exception-context', 'kept')
    throw new HTTPException(401, { message: 'Sign in again.' })
  })

  r.get('/http-unavailable', () => {
    throw new HTTPException(503, { message: 'Come back later.' })
  })

  r.get('/http-empty', () => {
    throw new HTTPException(418)
  })

  r.get('/http-custom', (c) => {
    c.header('x-exception-context', 'kept')
    c.header('set-cookie', 'context=1')
    c.header('retry-after', '10')
    throw new HTTPException(503, {
      res: new Response('Try again later.', {
        status: 429,
        statusText: 'Retry later',
        headers: {
          'retry-after': '60',
          vary: 'Accept-Encoding',
          'cache-control': 'max-age=60',
          'set-cookie': 'exception=2',
        },
      }),
    })
  })
})
