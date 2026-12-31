import {
  type Context,
  type ExecutionContext,
  type Hono,
  type MiddlewareHandler,
} from 'hono'

export function formMethod(app: Hono): MiddlewareHandler {
  return async (c, next) => {
    const request = c.req.raw

    const mediaType = request.headers
      .get('content-type')
      ?.split(';')[0]
      ?.trim()
      .toLowerCase()

    if (
      request.method !== 'POST' ||
      (mediaType !== 'application/x-www-form-urlencoded' &&
        mediaType !== 'multipart/form-data')
    ) {
      return next()
    }

    // Hono's override accepts any HTTP verb and rebuilds the form body.
    const form = await request
      .clone()
      .formData()
      .catch(() => undefined)

    const method = form?.get('_method')

    if (method !== 'PATCH' && method !== 'PUT' && method !== 'DELETE') {
      return next()
    }

    return app.fetch(
      new Request(request, { method }),
      c.env,
      executionContext(c),
    )
  }
}

function executionContext(c: Context): ExecutionContext | undefined {
  // Hono's app.request() also works without a Worker execution context.
  try {
    return c.executionCtx
  } catch {
    return undefined
  }
}
