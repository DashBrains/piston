import { type Context } from 'hono'
import { type HTTPException } from 'hono/http-exception'

export function routeNotFound(c: Context): Response {
  dropCacheHeader(c)

  return c.json(
    { error: { code: 'route_not_found', message: 'Not found.' } },
    404,
  )
}

export function answerError(error: unknown, c: Context): Response {
  // Hono only handles instances of Error, so anything else is thrown again.
  if (!(error instanceof Error)) throw error

  if (isHttpException(error)) {
    const response = error.getResponse()

    // This keeps the headers set on the context, as Hono's own handler does.
    return c.newResponse(response.body, response)
  }

  dropCacheHeader(c)

  if (error.name === 'RecordNotFound') {
    return c.json(
      { error: { code: 'record_not_found', message: 'Not found.' } },
      404,
    )
  }

  if (
    (error.name === 'InvalidInput' || error.name === 'RecordInvalid') &&
    'errors' in error
  ) {
    const code =
      error.name === 'InvalidInput' ? 'invalid_input' : 'record_invalid'

    return c.json(
      {
        error: {
          code,
          message: 'Some fields are not valid.',
          fields: error.errors,
        },
      },
      422,
    )
  }

  // eslint-disable-next-line no-console -- Report unexpected errors to the Worker log.
  console.error(error)

  return c.json(
    { error: { code: 'internal_error', message: 'Internal server error.' } },
    500,
  )
}

function isHttpException(error: Error): error is HTTPException {
  return 'getResponse' in error
}

/** A public page may have failed, and a cache must not keep the error. */
function dropCacheHeader(c: Context): void {
  c.header('cache-control', undefined)
}
