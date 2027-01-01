import { type Cookies, cookieHeader } from '@pistonjs/core/cookies'
import { env, exports } from 'cloudflare:workers'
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

/** Sends requests to the test application's Worker. */
export interface TestClient {
  readonly connect: (
    path: string,
    options?: RequestOptions,
  ) => Promise<BrowserConnection>
  readonly get: Send<Query>
  readonly post: Send<Form>
  readonly put: Send<Form>
  readonly patch: Send<Form>
  readonly delete: Send<Form>
  readonly json: {
    readonly get: Send<Query>
    readonly post: Send<Json>
    readonly put: Send<Json>
    readonly patch: Send<Json>
    readonly delete: Send<Json>
  }
}

function get(accept: string, cookies: string): Send<Query> {
  return (path, query, options) => {
    const url = new URL(path, siteOrigin)

    for (const [name, value] of fields(query)) {
      url.searchParams.append(name, text(value))
    }

    return send(url, {
      method: 'GET',
      accept,
      cookies,
      headers: options?.headers,
    })
  }
}

function form(method: WriteMethod, cookies: string): Send<Form> {
  return (path, data, options) =>
    send(new URL(path, siteOrigin), {
      method,
      accept: browserAccept,
      cookies,
      headers: options?.headers,
      body: data === undefined ? undefined : formBody(data),
    })
}

function json(method: WriteMethod, cookies: string): Send<Json> {
  return (path, data, options) =>
    send(new URL(path, siteOrigin), {
      method,
      accept: jsonType,
      cookies,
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
  readonly cookies: string
  readonly headers?: RequestHeaders | undefined
  readonly body?: FormData | URLSearchParams | string | undefined
  readonly contentType?: string | undefined
}

function send(url: URL, options: SendOptions): Promise<Response> {
  const headers = new Headers(options.headers)

  if (!headers.has('accept')) headers.set('accept', options.accept)
  if (!headers.has('origin')) headers.set('origin', url.origin)

  const cookies = [headers.get('cookie'), options.cookies].filter(Boolean)

  if (cookies.length > 0) headers.set('cookie', cookies.join('; '))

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
  cookies: string,
  options?: RequestOptions,
): Promise<BrowserConnection> {
  const url = new URL(path, siteOrigin)
  const headers = new Headers(options?.headers)
  headers.set('upgrade', 'websocket')

  const response = await send(url, {
    method: 'GET',
    accept: jsonType,
    cookies,
    headers,
  })

  return acceptConnection(path, response)
}

function client(cookies = ''): TestClient {
  return {
    connect: (path, options) => connect(path, cookies, options),
    get: get(browserAccept, cookies),
    post: form('POST', cookies),
    put: form('PUT', cookies),
    patch: form('PATCH', cookies),
    delete: form('DELETE', cookies),
    json: {
      get: get(jsonType, cookies),
      post: json('POST', cookies),
      put: json('PUT', cookies),
      patch: json('PATCH', cookies),
      delete: json('DELETE', cookies),
    },
  }
}

async function withCookies(
  write: (cookies: Cookies) => unknown,
): Promise<TestClient> {
  return client(await cookieHeader(siteOrigin, env, write))
}

/** Calls the test application's Worker and returns its response. */
export const request = {
  ...client(),
  withCookies,
} as const
