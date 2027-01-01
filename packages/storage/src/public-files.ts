import { env } from 'cloudflare:workers'
import { type Duration, parseDuration } from '@pistonjs/core/duration'
import { readSigned, signValue } from '@pistonjs/core/signing'
import { keyForPublicPath, pathForPublicKey } from './file-keys.js'
import { StoredFileNotFound, fileResponse } from './files/index.js'

interface FileContext {
  readonly req: { readonly raw: Request }
  notFound(): Response | Promise<Response>
}

type PublicFilesMiddleware = (
  context: FileContext,
  next: () => Promise<void>,
) => Promise<Response | void>

let mount: string | undefined

const temporaryPrefix = 'temporary/'

/** Serves public and temporary file links from the application's bucket. */
export function publicFiles(path = '/files'): PublicFilesMiddleware {
  if (!/^(?:\/[a-zA-Z0-9_-]+)+$/.test(path)) {
    throw new TypeError('publicFiles() needs a path such as "/files".')
  }

  mount = path
  const prefix = `${path}/`

  return async (context, next) => {
    const request = context.req.raw

    if (request.method !== 'GET' && request.method !== 'HEAD') return next()

    // Match the request's path before decoding or normalizing any segments.
    const [, pathname = '/'] =
      /^[^:]+:\/\/[^/?#]+(\/[^?#]*)?/.exec(request.url) ?? []

    if (pathname === path) return context.notFound()
    if (!pathname.startsWith(prefix)) return next()

    const relativePath = pathname.slice(prefix.length)
    const isTemporary = relativePath.startsWith(temporaryPrefix)

    const key = isTemporary
      ? await readSigned(env, {
          purpose: 'file-link',
          signed: relativePath.slice(temporaryPrefix.length),
        })
      : keyForPublicPath(relativePath)

    if (key === undefined) return context.notFound()

    try {
      return await fileResponse(key, request, {
        cache: isTemporary ? 'private' : 'public',
      })
    } catch (error) {
      if (error instanceof StoredFileNotFound) return context.notFound()

      throw error
    }
  }
}

export function publicFileURL(key: string | undefined): string | undefined {
  const path = key === undefined ? undefined : pathForPublicKey(key)

  if (mount === undefined || path === undefined) return undefined

  return `${mount}/${path}`
}

export function requirePublicFileURL(key: string | undefined): string {
  requireMount()
  const url = publicFileURL(key)

  if (url === undefined) {
    throw new Error('Save the file again to give it a public URL.')
  }

  return url
}

export async function temporaryFileURL(
  key: string | undefined,
  expiresIn: Duration,
): Promise<string> {
  const path = requireMount()

  if (key === undefined) {
    throw new Error('Save the file before calling temporaryUrl().')
  }

  const milliseconds = parseDuration(expiresIn, 'temporaryUrl() expiresIn')

  const signed = await signValue(env, {
    purpose: 'file-link',
    value: key,
    expiresAt: Date.now() + milliseconds,
  })

  return `${path}/${temporaryPrefix}${signed}`
}

function requireMount(): string {
  if (mount === undefined) {
    throw new Error(
      'Add r.use(publicFiles()) at the start of config/routes.ts.',
    )
  }

  return mount
}
