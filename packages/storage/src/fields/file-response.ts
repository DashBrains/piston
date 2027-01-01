import { bucket } from '../bucket.js'
import { disposition, fileName } from './file-name.js'
import { canUseRange, conditionalStatus } from './request-conditions.js'
import { type StoredMetadata, StoredFileNotFound } from './stored-file.js'

type Range = { readonly start: number; readonly end: number } | 'unsatisfiable'

export async function fileResponse(
  file: StoredMetadata,
  request: Request,
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } })
  }

  const storage = bucket()
  const { key } = file
  const rangeHeader = request.headers.get('range')

  let range =
    request.method === 'GET' ? byteRange(rangeHeader, file.size) : undefined

  const ifRange = request.headers.get('if-range')

  if (
    request.method === 'HEAD' ||
    range === 'unsatisfiable' ||
    (range !== undefined && ifRange !== null)
  ) {
    const object = await storage.head(key)

    if (object === null) throw new StoredFileNotFound(key)

    const headers = responseHeaders(file, object)
    const status = conditionalStatus(request.headers, object)

    if (status !== undefined) return withoutBody(status, headers)
    if (request.method === 'HEAD') return new Response(null, { headers })

    if (ifRange !== null && !canUseRange(ifRange, object)) range = undefined

    if (range === 'unsatisfiable') {
      headers.set('content-range', `bytes */${object.size}`)

      return withoutBody(416, headers)
    }
  }

  const options = range === undefined ? {} : { range: request.headers }
  const object = await storage.get(key, { ...options, onlyIf: request.headers })

  if (object === null) throw new StoredFileNotFound(key)

  const headers = responseHeaders(file, object)
  const status = conditionalStatus(request.headers, object)

  if (status !== undefined) {
    if ('body' in object) await object.body.cancel()

    return withoutBody(status, headers)
  }

  // Some R2 implementations exclude equality for If-Unmodified-Since.
  // The HTTP condition passed against this immutable key's metadata.
  const content = 'body' in object ? object : await storage.get(key, options)

  if (content === null) throw new StoredFileNotFound(key)

  if (range !== undefined) {
    const { start, end } = range
    headers.set('content-range', `bytes ${start}-${end}/${object.size}`)
    headers.set('content-length', String(end - start + 1))

    return new Response(content.body, { status: 206, headers })
  }

  return new Response(content.body, { headers })
}

function byteRange(header: string | null, size: number): Range | undefined {
  if (header === null) return undefined

  const [, first, last] = /^bytes=(\d*)-(\d*)$/i.exec(header) ?? []

  if (
    first === undefined ||
    last === undefined ||
    (first === '' && last === '')
  ) {
    return undefined
  }

  if (size === 0) return 'unsatisfiable'

  if (first === '') {
    const suffix = Number(last)

    return suffix === 0
      ? 'unsatisfiable'
      : { start: Math.max(0, size - suffix), end: size - 1 }
  }

  const start = Number(first)
  const end = last === '' ? size - 1 : Math.min(Number(last), size - 1)

  return start > end ? 'unsatisfiable' : { start, end }
}

function responseHeaders(file: StoredMetadata, object: R2Object): Headers {
  return new Headers({
    'content-type': file.type,
    'content-length': String(object.size),
    'content-disposition': disposition(file.type, fileName(file.name)),
    'last-modified': object.uploaded.toUTCString(),
    etag: object.httpEtag,
    'accept-ranges': 'bytes',
    'x-content-type-options': 'nosniff',
    'cache-control': 'private, no-cache',
  })
}

function withoutBody(status: 304 | 412 | 416, headers: Headers): Response {
  headers.delete('content-length')

  return new Response(null, { status, headers })
}
