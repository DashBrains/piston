import { bucket } from '../bucket.js'
import { disposition, fileName } from './file-name.js'
import { canOpenInline } from './media-types.js'
import { canUseRange, conditionalStatus } from './request-conditions.js'
import { type StoredMetadata, StoredFileNotFound } from './stored-file.js'

type Range = { readonly start: number; readonly end: number } | 'unsatisfiable'

export async function fileResponse(
  file: StoredMetadata,
  request: Request,
): Promise<Response> {
  const storage = bucket()
  const { key } = file
  const { method, headers: sent } = request

  let range =
    method === 'GET' ? byteRange(sent.get('range'), file.size) : undefined

  const ifRange = sent.get('if-range')

  const conditional =
    method === 'GET' &&
    [
      'if-match',
      'if-none-match',
      'if-modified-since',
      'if-unmodified-since',
    ].some((header) => sent.has(header))

  if (
    method === 'HEAD' ||
    conditional ||
    range === 'unsatisfiable' ||
    (range !== undefined && ifRange !== null)
  ) {
    const object = await storage.head(key)

    if (object === null) throw new StoredFileNotFound(key)

    const headers = responseHeaders(file, object)
    const status = conditionalStatus(sent, object)

    if (status !== undefined) return withoutBody(status, headers)
    if (method === 'HEAD') return new Response(null, { headers })

    if (ifRange !== null && !canUseRange(ifRange, object)) range = undefined

    if (range === 'unsatisfiable') {
      headers.set('content-range', `bytes */${object.size}`)

      return withoutBody(416, headers)
    }
  }

  const options =
    range === undefined
      ? undefined
      : {
          range: { offset: range.start, length: range.end - range.start + 1 },
        }

  const object = await storage.get(key, options)

  if (object === null) throw new StoredFileNotFound(key)

  const headers = responseHeaders(file, object)

  if (range !== undefined) {
    const { start, end } = range
    headers.set('content-range', `bytes ${start}-${end}/${object.size}`)
    headers.set('content-length', String(end - start + 1))

    return new Response(object.body, { status: 206, headers })
  }

  return new Response(object.body, { headers })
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

  if (first === '') {
    const suffix = Number(last)

    return suffix === 0 || size === 0
      ? 'unsatisfiable'
      : { start: Math.max(0, size - suffix), end: size - 1 }
  }

  if (last !== '' && BigInt(first) > BigInt(last)) return undefined

  const start = Number(first)

  if (start >= size) return 'unsatisfiable'

  const end = last === '' ? size - 1 : Math.min(Number(last), size - 1)

  return { start, end }
}

function responseHeaders(file: StoredMetadata, object: R2Object): Headers {
  return new Headers({
    'content-type': canOpenInline(file.type)
      ? file.type
      : 'application/octet-stream',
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
