import { type Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { type ContentfulStatusCode } from 'hono/utils/http-status'
import { snakeCase } from '../names/index.js'
import { InvalidInput } from '../params/invalid-input.js'
import { type FieldIssue, messagesByField } from '../params/messages.js'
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

  if (browser && error instanceof HTTPException && error.res === undefined) {
    if (error.status >= 500) logError(error)

    return renderErrorPage(
      c,
      error.status,
      error.message || httpStatusMessage(error.status),
      error,
      appearance,
    )
  }

  if (hasResponse(error)) {
    const response = error.getResponse()

    if (response.status >= 500) logError(error)

    return response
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

    if (!isErrorStatus(status)) {
      throw new RangeError(
        `${error.name}.status must be an HTTP status that permits a response body.`,
      )
    }

    if (status >= 500) logError(error)

    return {
      status,
      code: snakeCase(error.name),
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

function isErrorStatus(status: number): status is ContentfulStatusCode {
  return (
    Number.isInteger(status) &&
    status >= 200 &&
    status <= 599 &&
    ![204, 205, 304].includes(status)
  )
}

function errorJson(c: Context, answer: ErrorAnswer): Response {
  return c.json(errorBody(answer), answer.status)
}

function errorBody({ status: _status, ...error }: ErrorAnswer): {
  error: Omit<ErrorAnswer, 'status'>
} {
  return { error }
}

export const channelErrors = {
  invalid(issues: readonly FieldIssue[]): ReturnType<typeof errorBody> {
    return errorBody(describeError(new InvalidInput(messagesByField(issues))))
  },
  failure(error: unknown): ReturnType<typeof errorBody> {
    logError(error)

    if (error instanceof ApplicationError) {
      const { status } = error.constructor as typeof ApplicationError

      if (status < 500 && isErrorStatus(status))
        return errorBody(describeError(error))
    }

    return errorBody(internalError)
  },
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
