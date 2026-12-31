import { type Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { type ContentfulStatusCode } from 'hono/utils/http-status'
import { wantsHtml } from '../responses/index.js'
import { ApplicationError } from './application-error.js'
import { type ErrorAppearance, renderErrorPage } from './error-page.js'
import { httpStatusMessage } from './http-status-message.js'
import { logError } from './log-error.js'

interface ErrorAnswer {
  readonly status: ContentfulStatusCode
  readonly code: string
  readonly message: string
  readonly fields?: unknown
}

const internalError: ErrorAnswer = {
  status: 500,
  code: 'internal_error',
  message: 'Internal server error.',
}

export function answerError(
  error: unknown,
  c: Context,
  appearance: ErrorAppearance,
): Response | Promise<Response> {
  const browser = wantsHtml(c)

  if (browser && error instanceof HTTPException) {
    if (error.res !== undefined) return exceptionResponse(c, error.res)

    return renderErrorPage(
      c,
      error.status,
      error.message || httpStatusMessage(error.status),
      error,
      appearance,
    )
  }

  if (hasResponse(error)) {
    return exceptionResponse(c, error.getResponse())
  }

  const answer = describeError(error)

  return browser
    ? renderErrorPage(c, answer.status, answer.message, error, appearance)
    : errorJson(c, answer)
}

export function answerRescueFailure(
  error: unknown,
  c: Context,
): Response | Promise<Response> {
  logError(error)

  return wantsHtml(c)
    ? renderErrorPage(c, internalError.status, internalError.message, error, {
        errorPage: null,
        layout: null,
      })
    : errorJson(c, internalError)
}

function describeError(error: unknown): ErrorAnswer {
  if (error instanceof ApplicationError) {
    const { status } = error.constructor as typeof ApplicationError

    if (
      !Number.isInteger(status) ||
      status < 200 ||
      status > 599 ||
      [204, 205, 304].includes(status)
    ) {
      throw new RangeError(
        `${error.name}.status must be an HTTP status that permits a response body.`,
      )
    }

    if (status >= 500) logError(error)

    const code = error.name
      .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .toLowerCase()

    return {
      status: status as ContentfulStatusCode,
      code,
      message: error.message,
    }
  }

  if (error instanceof Error) {
    if (error.name === 'RecordNotFound') {
      return { status: 404, code: 'record_not_found', message: 'Not found.' }
    }

    if (error.name === 'RecordHasChildren') {
      return {
        status: 409,
        code: 'record_has_children',
        message: 'Other records still depend on this one.',
      }
    }

    if (
      (error.name === 'InvalidInput' || error.name === 'RecordInvalid') &&
      'errors' in error
    ) {
      return {
        status: 422,
        code:
          error.name === 'InvalidInput' ? 'invalid_input' : 'record_invalid',
        message: 'Some fields are not valid.',
        fields: error.errors,
      }
    }
  }

  logError(error)

  return internalError
}

function errorJson(c: Context, { status, ...error }: ErrorAnswer): Response {
  return c.json({ error }, status)
}

function hasResponse(
  error: unknown,
): error is Error & { getResponse(): Response } {
  return (
    error instanceof Error &&
    'getResponse' in error &&
    typeof error.getResponse === 'function'
  )
}

function exceptionResponse(c: Context, response: Response): Response {
  // Reading c.res makes Hono merge into a copy of the context headers.
  const hasContextCookies = c.res.headers.has('set-cookie')
  const result = c.newResponse(response.body, response)

  if (hasContextCookies && response.headers.has('set-cookie')) {
    c.header('set-cookie', undefined)

    for (const cookie of result.headers.getSetCookie()) {
      c.header('set-cookie', cookie, { append: true })
    }
  }

  return new Response(result.body, {
    status: result.status,
    statusText: response.statusText,
    headers: result.headers,
  })
}
