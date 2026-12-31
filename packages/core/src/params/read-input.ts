import { type Context } from 'hono'
import { InvalidInput } from './invalid-input.js'

/** A path, a query and a form send text. JSON has types of its own. */
export type Source = 'json' | 'text'

interface Sent {
  /** A list when a query or a form repeats the name. */
  readonly value: unknown
  readonly source: Source
}

/** What a request holds, by name. */
export type Input = ReadonlyMap<string, Sent>

/** Reads the path, the body and the query, in that order of precedence. */
export async function readInput(c: Context): Promise<Input> {
  const input = new Map([
    ...textValues(new URL(c.req.url).searchParams),
    ...(await readBody(c)),
    ...textValues(Object.entries(c.req.param())),
  ])

  // Object.assign() would make its value the prototype of the target.
  input.delete('__proto__')

  return input
}

async function readBody(c: Context): Promise<Input> {
  const [type = ''] = (c.req.header('content-type') ?? '').split(';')

  switch (type.trim().toLowerCase()) {
    case 'application/json':
      return jsonValues(await c.req.text())
    case 'application/x-www-form-urlencoded':
      return textValues(new URLSearchParams(await c.req.text()))
    case 'multipart/form-data':
      return textValues(await readFormData(c))
    default:
      return new Map()
  }
}

function jsonValues(text: string): Input {
  if (text === '') return new Map()

  const body = parseJson(text)

  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new InvalidInput({ base: ['The JSON body must be an object'] })
  }

  return new Map(
    Object.entries(body).map(([name, value]) => [
      name,
      { value, source: 'json' },
    ]),
  )
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    // The error quotes the body, so it does not become the cause.
    throw new InvalidInput({ base: ['The body is not valid JSON'] })
  }
}

async function readFormData(c: Context): Promise<FormData> {
  // Hono keeps the bytes. Only a body that cannot be parsed is invalid input,
  // not one that fails to arrive.
  await c.req.arrayBuffer()

  try {
    return await c.req.formData()
  } catch {
    throw new InvalidInput({ base: ['The body is not a valid form'] })
  }
}

function textValues(entries: Iterable<[string, unknown]>): Input {
  const lists = Map.groupBy(entries, ([name]) => name)

  return new Map(
    [...lists].map(([name, sent]) => {
      const values = sent.map(([, value]) => value)

      return [
        name,
        { value: values.length === 1 ? values[0] : values, source: 'text' },
      ]
    }),
  )
}
