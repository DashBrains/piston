import { exports } from 'cloudflare:workers'
import { type BrowserConnection, acceptConnection } from './socket.js'

export const siteOrigin = 'https://app.test'

const browserAccept =
  'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'

const jsonType = 'application/json'

type FieldText = string | number | boolean | Date
type Fields<Value> = Readonly<
  Record<string, Value | readonly (Value | undefined)[] | undefined>
>
type Query = Fields<FieldText>
type Form = Fields<FieldText | File>
type Json =
  | string
  | number
  | boolean
  | null
  | readonly Json[]
  | { readonly [name: string]: Json | undefined }

type RequestHeaders = NonNullable<RequestInit['headers']>

interface RequestOptions {
  readonly headers?: RequestHeaders | undefined
}

type WriteMethod = 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type Send<Data> = (
  path: string,
  data?: Data,
  options?: RequestOptions,
) => Promise<Response>

function get(accept: string): Send<Query> {
  return (path, query, options) => {
    const url = new URL(path, siteOrigin)

    for (const [name, value] of fields(query)) {
      url.searchParams.append(name, text(value))
    }

    return send(url, { method: 'GET', accept, headers: options?.headers })
  }
}

function form(method: WriteMethod): Send<Form> {
  return (path, data, options) =>
    send(new URL(path, siteOrigin), {
      method,
      accept: browserAccept,
      headers: options?.headers,
      body: data === undefined ? undefined : formBody(data),
    })
}

function json(method: WriteMethod): Send<Json> {
  return (path, data, options) =>
    send(new URL(path, siteOrigin), {
      method,
      accept: jsonType,
      headers: options?.headers,
      body: data === undefined ? undefined : JSON.stringify(data),
      contentType: data === undefined ? undefined : jsonType,
    })
}

function* fields<Value extends FieldText | File>(
  data: Fields<Value> | undefined,
): Generator<[string, Value]> {
  for (const [name, field] of Object.entries(data ?? {})) {
    const values = isList(field) ? field : [field]

    for (const value of values) {
      if (value !== undefined) yield [name, value]
    }
  }
}

function isList<Value>(
  field: Value | readonly Value[],
): field is readonly Value[] {
  return Array.isArray(field)
}

function text(value: FieldText): string {
  return value instanceof Date ? value.toISOString() : String(value)
}

function formBody(data: Form): URLSearchParams | FormData {
  const encoded = new FormData()
  let hasFile = false

  for (const [name, value] of fields(data)) {
    if (value instanceof File) {
      encoded.append(name, value)
      hasFile = true
    } else {
      encoded.append(name, text(value))
    }
  }

  if (hasFile) return encoded

  return new URLSearchParams(
    Array.from(encoded, ([name, value]) => [name, String(value)]),
  )
}

interface SendOptions {
  readonly method: WriteMethod | 'GET'
  readonly accept: string
  readonly headers?: RequestHeaders | undefined
  readonly body?: FormData | URLSearchParams | string | undefined
  readonly contentType?: string | undefined
}

function send(url: URL, options: SendOptions): Promise<Response> {
  const headers = new Headers(options.headers)

  if (!headers.has('accept')) headers.set('accept', options.accept)
  if (!headers.has('origin')) headers.set('origin', url.origin)

  if (options.contentType !== undefined && !headers.has('content-type')) {
    headers.set('content-type', options.contentType)
  }

  return exports.default.fetch(url.href, {
    method: options.method,
    redirect: 'manual',
    headers,
    body: options.body ?? null,
  })
}

async function connect(
  path: string,
  options?: RequestOptions,
): Promise<BrowserConnection> {
  const url = new URL(path, siteOrigin)
  const headers = new Headers(options?.headers)
  headers.set('upgrade', 'websocket')

  const response = await send(url, { method: 'GET', accept: jsonType, headers })

  return acceptConnection(path, response)
}

/** Calls the test application's Worker and returns its response. */
export const request = {
  connect,
  get: get(browserAccept),
  post: form('POST'),
  put: form('PUT'),
  patch: form('PATCH'),
  delete: form('DELETE'),
  json: {
    get: get(jsonType),
    post: json('POST'),
    put: json('PUT'),
    patch: json('PATCH'),
    delete: json('DELETE'),
  },
} as const
