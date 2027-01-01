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

/** Serves public file fields from the application's bucket. */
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

    const key = keyForPublicPath(pathname.slice(prefix.length))

    if (key === undefined) return context.notFound()

    try {
      return await fileResponse(key, request)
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
  if (mount === undefined) {
    throw new Error(
      'Add r.use(publicFiles()) at the start of config/routes.ts.',
    )
  }

  const url = publicFileURL(key)

  if (url === undefined) {
    throw new Error('Save the file again to give it a public URL.')
  }

  return url
}
