import { bucket } from '../bucket.js'
import { disposition, fileName } from './file-name.js'
import { canOpenInline } from './media-types.js'
import { canUseRange, conditionalStatus } from './request-conditions.js'
import { StoredFileNotFound } from './not-found.js'

type Range = { readonly start: number; readonly end: number } | 'unsatisfiable'

interface DownloadDetails {
  readonly name: string
  readonly type: string
  readonly size: number
}

interface FileResponseOptions {
  readonly file?: DownloadDetails
  readonly cache: 'public' | 'private'
}

export async function fileResponse(
  key: string,
  request: Request,
  options: FileResponseOptions,
): Promise<Response> {
  const storage = bucket()
  const { file } = options
  const { method, headers: sent } = request

  const rangeHeader = method === 'GET' ? sent.get('range') : null
  let range = file === undefined ? undefined : byteRange(rangeHeader, file.size)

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
    (file === undefined && rangeHeader !== null) ||
    range === 'unsatisfiable' ||
    (range !== undefined && ifRange !== null)
  ) {
    const object = await storage.head(key)

    if (object === null) throw new StoredFileNotFound(key)

    const headers = responseHeaders(object, options)
    const status = conditionalStatus(sent, object)

    if (status !== undefined) return withoutBody(status, headers)
    if (method === 'HEAD') return new Response(null, { headers })

    range = byteRange(rangeHeader, object.size)

    if (ifRange !== null && !canUseRange(ifRange, object)) range = undefined

    if (range === 'unsatisfiable') {
      headers.set('content-range', `bytes */${object.size}`)

      return withoutBody(416, headers)
    }
  }

  const rangeOptions =
    range === undefined
      ? undefined
      : {
          range: { offset: range.start, length: range.end - range.start + 1 },
        }

  const object = await storage.get(key, rangeOptions)

  if (object === null) throw new StoredFileNotFound(key)

  const headers = responseHeaders(object, options)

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

function responseHeaders(
  object: R2Object,
  { cache, file }: FileResponseOptions,
): Headers {
  const { httpMetadata } = object

  const type =
    file?.type ?? httpMetadata?.contentType ?? 'application/octet-stream'

  const contentDisposition =
    file === undefined
      ? (httpMetadata?.contentDisposition ?? disposition(type, 'download'))
      : disposition(type, fileName(file.name))

  return new Headers({
    'content-type': canOpenInline(type) ? type : 'application/octet-stream',
    'content-length': String(object.size),
    'content-disposition': contentDisposition,
    'last-modified': object.uploaded.toUTCString(),
    etag: object.httpEtag,
    'accept-ranges': 'bytes',
    'x-content-type-options': 'nosniff',
    'cache-control':
      cache === 'public'
        ? 'public, max-age=31536000, immutable'
        : 'private, no-cache',
  })
}

function withoutBody(status: 304 | 412 | 416, headers: Headers): Response {
  headers.delete('content-length')

  if (status !== 304) headers.set('cache-control', 'no-store')

  return new Response(null, { status, headers })
}
