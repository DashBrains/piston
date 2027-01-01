import { Model } from '@pistonjs/database'
import { env } from 'cloudflare:workers'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  type StoredFile,
  StoredFileNotFound,
  file,
} from '../src/fields/index.js'
import { bucket } from '../src/index.js'
import { pdf } from './file-fixture.js'

class Download extends Model.fields({ file: file().required() }) {}

const { DB: d1 } = env as { DB: D1Database }

beforeEach(async () => {
  await d1.batch([
    d1.prepare('DROP TABLE IF EXISTS downloads'),
    d1.prepare(
      'CREATE TABLE downloads (id INTEGER PRIMARY KEY AUTOINCREMENT, file TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)',
    ),
  ])

  vi.restoreAllMocks()
})

async function save(
  upload = pdf('content', 'directory\\f</résumé%.pdf'),
): Promise<StoredFile> {
  return (await Download.create({ file: upload })).file
}

function request(headers?: HeadersInit, method = 'GET'): Request {
  return new Request('https://example.test/download', {
    method,
    ...(headers !== undefined && { headers }),
  })
}

it('requires the public files middleware for a temporary link', async () => {
  const file = await save()

  await expect(file.temporaryUrl({ expiresIn: '15 minutes' })).rejects.toThrow(
    'Add r.use(publicFiles()) at the start of config/routes.ts.',
  )
})

it('streams the file with browser headers and a safe filename', async () => {
  const file = await save(pdf('content', 'ignored\\résumé%"\u007f.pdf'))
  const reply = await file['~response'](request())
  const object = await bucket().head(file.key ?? '')

  expect(reply.status).toBe(200)
  expect(reply.headers.get('content-type')).toBe('application/pdf')
  expect(reply.headers.get('content-length')).toBe(String(file.size))
  expect(reply.headers.get('etag')).toBe(object?.httpEtag)
  expect(reply.headers.get('accept-ranges')).toBe('bytes')
  expect(reply.headers.get('x-content-type-options')).toBe('nosniff')
  expect(reply.headers.get('cache-control')).toBe('private, no-cache')

  expect(reply.headers.get('content-disposition')).toBe(
    'inline; filename="r_sum___.pdf"; filename*=UTF-8\'\'r%C3%A9sum%C3%A9%25%22.pdf',
  )

  expect(await responseText(reply)).toBe(await pdf('content').text())
})

it.each([
  'text/html',
  'image/svg+xml',
  'text/javascript',
  'text/css',
  'text/plain',
  '',
])('downloads unrecognized content with type %s', async (type) => {
  const file = await save(
    new File(['data'], `path/${'x'.repeat(200)}`, { type }),
  )

  const response = await file['~response'](request())

  expect(file.name).toHaveLength(180)
  expect(response.headers.get('content-disposition')).toMatch(/^attachment; /)

  const storedType = type || 'application/octet-stream'
  expect(file.type).toBe(storedType)
  expect(file.toJSON().type).toBe(storedType)

  expect((await bucket().head(file.key ?? ''))?.httpMetadata?.contentType).toBe(
    storedType,
  )

  expect(response.headers.get('content-type')).toBe('application/octet-stream')

  expect(await responseText(response)).toBe('data')
})

it('uses head for HEAD', async () => {
  const file = await save()
  const head = vi.spyOn(bucket(), 'head')
  const get = vi.spyOn(bucket(), 'get')
  const reply = await file['~response'](request({ range: 'bytes=0-2' }, 'HEAD'))

  expect(reply.status).toBe(200)
  expect(reply.headers.get('content-length')).toBe(String(file.size))
  expect(reply.body).toBeNull()
  expect(head).toHaveBeenCalledWith(file.key)
  expect(get).not.toHaveBeenCalled()
})

it('ignores range and conditional headers for POST', async () => {
  const file = await save()

  const reply = await file['~response'](
    request(
      { range: 'bytes=0-2', 'if-match': '"wrong"', 'if-none-match': '*' },
      'POST',
    ),
  )

  expect(reply.status).toBe(200)
  expect(reply.headers.get('content-range')).toBeNull()
  expect(await responseText(reply)).toBe(await pdf('content').text())
})

it.each([
  ['bytes=0-3', 0, 3],
  ['bytes=2-', 2, 15],
  ['bytes=-4', 12, 15],
  ['bytes=12-99', 12, 15],
  ['bytes=-50', 0, 15],
])('serves one range %s', async (range, first, last) => {
  const file = await save()
  const reply = await file['~response'](request({ range }))

  expect(reply.status).toBe(206)
  expect(reply.headers.get('cache-control')).toBe('private, no-cache')
  expect(reply.headers.get('content-range')).toBe(`bytes ${first}-${last}/16`)
  expect(reply.headers.get('content-length')).toBe(String(last - first + 1))

  expect(await responseText(reply)).toBe(
    '%PDF-1.7\ncontent'.slice(first, last + 1),
  )
})

it('returns 416 with the full length for an unsatisfiable range', async () => {
  const file = await save()
  const unsatisfied = await file['~response'](request({ range: 'bytes=50-' }))

  expect(unsatisfied.status).toBe(416)
  expect(unsatisfied.headers.get('cache-control')).toBe('no-store')
  expect(unsatisfied.headers.get('content-range')).toBe('bytes */16')
  expect(unsatisfied.body).toBeNull()
})

it.each(['bytes=5-2', 'bytes=50-30', 'bytes=0-1,3-4'])(
  'ignores range %s',
  async (range) => {
    const file = await save()
    const reply = await file['~response'](request({ range }))

    expect(reply.status).toBe(200)
    expect(await responseText(reply)).toBe(await pdf('content').text())
  },
)

it.each(['GET', 'HEAD'])(
  'returns 304 and 412 for %s conditional requests',
  async (method) => {
    const file = await save()
    const object = await bucket().head(file.key ?? '')
    const etag = object?.httpEtag ?? ''
    const uploaded = object?.uploaded.toUTCString() ?? ''
    const get = vi.spyOn(bucket(), 'get')

    for (const headers of [
      { 'if-none-match': etag },
      { 'if-modified-since': uploaded },
    ]) {
      const matched = await file['~response'](
        request(headers as HeadersInit, method),
      )

      expect(matched.status).toBe(304)
      expect(matched.headers.get('cache-control')).toBe('private, no-cache')
      expect(matched.body).toBeNull()
      expect(matched.headers.get('etag')).toBe(etag)
    }

    const unmatched = await file['~response'](
      request({ 'if-match': '"wrong"', 'if-none-match': etag }, method),
    )

    expect(unmatched.status).toBe(412)
    expect(unmatched.headers.get('cache-control')).toBe('no-store')
    expect(unmatched.body).toBeNull()

    expect(get).not.toHaveBeenCalled()
  },
)

it.each([
  ['if-none-match', 200],
  ['if-match', 412],
] as const)(
  'handles a malformed %s without passing it to R2',
  async (header, status) => {
    const file = await save()
    const head = vi.spyOn(bucket(), 'head')
    const get = vi.spyOn(bucket(), 'get')
    const reply = await file['~response'](request({ [header]: 'abc' }))

    expect(reply.status).toBe(status)
    expect(head).toHaveBeenCalledExactlyOnceWith(file.key)

    if (status === 200) {
      expect(get).toHaveBeenCalledTimes(1)
      expect(get.mock.calls[0]?.[1]?.onlyIf).toBeUndefined()
      expect(await responseText(reply)).toBe(await pdf('content').text())
    } else {
      expect(get).not.toHaveBeenCalled()
      expect(reply.body).toBeNull()
    }
  },
)

it('applies If-Range and respects preconditions before a bad range', async () => {
  const file = await save()
  const etag = (await bucket().head(file.key ?? ''))?.httpEtag ?? ''

  const changed = await file['~response'](
    request({ range: 'bytes=0-2', 'if-range': '"wrong"' }),
  )

  expect(changed.status).toBe(200)
  expect(await responseText(changed)).toBe(await pdf('content').text())

  const unchanged = await file['~response'](
    request({ range: 'bytes=0-2', 'if-range': etag }),
  )

  expect(unchanged.status).toBe(206)
  expect(await responseText(unchanged)).toBe('%PD')

  const cached = await file['~response'](
    request({ range: 'bytes=30-', 'if-none-match': etag }),
  )

  expect(cached.status).toBe(304)
})

it('reports when the object was removed from R2', async () => {
  const file = await save()
  await bucket().delete(file.key ?? '')

  await expect(file['~response'](request())).rejects.toBeInstanceOf(
    StoredFileNotFound,
  )

  await expect(file['~response'](request({}, 'HEAD'))).rejects.toBeInstanceOf(
    StoredFileNotFound,
  )
})

async function responseText(response: Response): Promise<string> {
  return new TextDecoder().decode(await response.arrayBuffer())
}

it('accepts If-Unmodified-Since at the exact last modified time', async () => {
  const file = await save()

  const uploaded =
    (await bucket().head(file.key ?? ''))?.uploaded.toUTCString() ?? ''

  const response = await file['~response'](
    request({ 'if-unmodified-since': uploaded }),
  )

  expect(response.status).toBe(200)
  expect(await responseText(response)).toBe(await pdf('content').text())
})
