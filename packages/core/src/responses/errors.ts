import { type Context } from 'hono'
import { type HTTPException } from 'hono/http-exception'

export function routeNotFound(c: Context): Response {
  return c.json(
    { error: { code: 'route_not_found', message: 'Not found.' } },
    404,
  )
}

export function answerError(error: Error, c: Context): Response {
  if (isHttpException(error)) {
    const response = error.getResponse()

    // This keeps the headers set on the context, as Hono's own handler does.
    return c.newResponse(response.body, response)
  }

  // The page that failed may have been public, and a cache must not keep this.
  c.header('cache-control', undefined)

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
