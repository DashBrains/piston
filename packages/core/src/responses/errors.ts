import { type Context } from 'hono'
import { HTTPException } from 'hono/http-exception'

export function routeNotFound(c: Context): Response {
  return c.json(
    { error: { code: 'route_not_found', message: 'Not found.' } },
    404,
  )
}

export function answerError(error: Error, c: Context): Response {
  if (error instanceof HTTPException) return error.getResponse()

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
