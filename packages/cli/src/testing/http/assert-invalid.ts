import { htmlFields } from './html-fields.js'

/** Checks a 422 response for an error on the given field. */
export async function assertInvalid(
  response: Response,
  field: string,
  message?: string,
): Promise<void> {
  const error = new Error()
  Error.captureStackTrace(error, assertInvalid)

  const expected =
    message === undefined
      ? `an error on ${JSON.stringify(field)}`
      : `an error on ${JSON.stringify(field)} with message ${JSON.stringify(message)}`

  const summary = `Expected status 422 with ${expected}, but received status ${response.status}`
  const location = response.headers.get('location')

  if (response.status !== 422) {
    if (location !== null) {
      error.message = `${summary} with Location ${JSON.stringify(location)}.`
    } else {
      error.message = `${summary}. ${bodyPreview(await response.clone().text())}`
    }

    throw error
  }

  const body = await response.clone().text()

  const [type = ''] = (response.headers.get('content-type') ?? '')
    .toLowerCase()
    .split(';')

  const html = type.trim() === 'text/html'
  const fields = html ? await htmlFields(body) : jsonFields(body)

  // JSON names an invalid item of a list, as in `tags.1`. A page has one control.
  const messages = [...fields]
    .filter(([name]) => name === field || name.startsWith(`${field}.`))
    .flatMap(([, texts]) => texts)

  if (
    messages.some(
      (text) =>
        message === undefined ||
        (html ? text.includes(message) : text === message),
    )
  ) {
    return
  }

  const details =
    fields.size === 0
      ? bodyPreview(body)
      : `Fields with errors: ${JSON.stringify(Object.fromEntries(fields))}`

  error.message = `${summary}. ${details}`
  throw error
}

function jsonFields(body: string): ReadonlyMap<string, readonly string[]> {
  const fields = new Map<string, readonly string[]>()
  let data: unknown

  try {
    data = JSON.parse(body)
  } catch {
    return fields
  }

  if (
    !isRecord(data) ||
    !isRecord(data.error) ||
    !isRecord(data.error.fields)
  ) {
    return fields
  }

  for (const [name, messages] of Object.entries(data.error.fields)) {
    if (
      Array.isArray(messages) &&
      messages.length > 0 &&
      messages.every(
        (message): message is string => typeof message === 'string',
      )
    ) {
      fields.set(name, messages)
    }
  }

  return fields
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function bodyPreview(body: string): string {
  // The head of a page often starts with a long style sheet.
  const text = body.replace(/^[^]*<body[^>]*>/i, '').trim()
  const preview = text.split('\n', 3).join('\n').slice(0, 240)

  if (preview === '') return 'The response body was empty.'

  const suffix = preview.length < text.length ? '…' : ''

  return `Response body:\n${preview}${suffix}`
}
