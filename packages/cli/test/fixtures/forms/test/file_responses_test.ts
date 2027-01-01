import { expect, test } from 'vitest'

class DownloadsController extends Controller {
  show() {
    this.c.header('cache-control', 'no-store')
    this.c.header('content-disposition', 'attachment; filename="action.txt"')
    this.c.header('content-type', 'text/plain')
    this.c.header('set-cookie', 'action=1', { append: true })

    if (this.c.req.query('fail') === '1') {
      this.c.header('etag', '"stale"')

      return {
        async '~response'() {
          throw new Error('File disappeared')
        },
      }
    }

    const status = Number(this.c.req.query('status') ?? '200')

    return {
      async '~response'(req: Request) {
        const headers = new Headers({
          'cache-control': 'public, max-age=60',
          'content-disposition': 'inline; filename="file.txt"',
          'content-type': 'application/octet-stream',
          'set-cookie': 'file=1',
          'x-request-method': req.method,
          vary: 'Accept-Encoding',
        })

        const body =
          req.method === 'HEAD' || status === 304
            ? null
            : new Blob([req.headers.get('range') ?? 'file']).stream()

        return new Response(body, { status, headers })
      },
    }
  }

  data() {
    return { '~response': 'ordinary data' }
  }

  override rescue(error: unknown) {
    if (error instanceof Error && error.message === 'File disappeared') {
      return this.c.text(error.message, 404)
    }

    return super.rescue(error)
  }
}

const app = routes((r) => {
  r.use('/files', async (c, next) => {
    c.header('set-cookie', 'middleware=1', { append: true })
    c.header('x-middleware', 'kept')
    c.header('vary', 'Cookie')
    await next()
  })

  r.get('/files', DownloadsController, 'show')
  r.get('/data', DownloadsController, 'data')
})

test('returned files keep their status, stream and request headers', async () => {
  for (const status of [200, 206, 304, 412, 416]) {
    const response = await app.request(`/files?status=${status}`, {
      headers: { range: 'bytes=0-3' },
    })

    expect(response.status).toBe(status)
    expect(response.headers.get('cache-control')).toBe('no-store')

    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="action.txt"',
    )

    expect(response.headers.get('content-type')).toBe('text/plain')
    expect(response.headers.get('x-middleware')).toBe('kept')
    expect(response.headers.get('vary')).toBe('Cookie, Accept-Encoding')

    expect(response.headers.getSetCookie()).toEqual([
      'file=1',
      'middleware=1',
      'action=1',
    ])

    expect(response.bodyUsed).toBe(false)
    expect(await response.text()).toBe(status === 304 ? '' : 'bytes=0-3')
  }
})

test('a file source sees HEAD when Hono routes it to a GET action', async () => {
  const response = await app.request('/files?status=206', { method: 'HEAD' })

  expect(response.status).toBe(206)
  expect(response.headers.get('x-request-method')).toBe('HEAD')
  expect(response.body).toBeNull()
})

test('a failed file response goes to rescue without stale file headers', async () => {
  const response = await app.request('/files?fail=1')

  expect(response.status).toBe(404)
  expect(await response.text()).toBe('File disappeared')

  for (const header of ['cache-control', 'content-disposition', 'etag']) {
    expect(response.headers.get(header)).toBeNull()
  }

  expect(response.headers.get('x-middleware')).toBe('kept')
  expect(response.headers.getSetCookie()).toEqual(['middleware=1', 'action=1'])
})

test('a non-callable response property stays JSON data', async () => {
  const response = await app.request('/data')

  expect(await response.json()).toEqual({ '~response': 'ordinary data' })
})
