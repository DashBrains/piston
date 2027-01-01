import { reset, runInDurableObject } from 'cloudflare:test'
import { exports } from 'cloudflare:workers'
import { Controller, routes } from '@pistonjs/core'
import { routesOf } from '@pistonjs/core/routing'
import { beforeEach, expect, test, vi } from 'vitest'
import { Counter } from './counter.js'
import {
  ProductsController,
  TenantStore,
  allowSecondResponseChunk,
  firstRequestChunk,
  outerSignalAborted,
  requestSignalAborted,
  resetInsideTestState,
  responseStreamCancelled,
  traceLog,
  waitUntilDone,
} from './inside-fixture.js'
import { resetRegistry } from './registry-storage.js'
import { Product, Store } from './store.js'
import { DurableObject } from '@pistonjs/objects'
import { jobObjects } from '@pistonjs/objects/worker'

function send(url: string, init?: RequestInit): Promise<Response> {
  return exports.default.fetch(url, { redirect: 'manual', ...init })
}

beforeEach(async () => {
  await reset()
  resetInsideTestState()
  await resetRegistry()
  await TenantStore.create({ domain: 'acme.example' })
  await TenantStore.create({ domain: 'globex.example' })
})

test('routes by domain and isolates rows across concurrent objects', async () => {
  const [acmeCreate, globexCreate] = await Promise.all([
    send('https://acme.example/products', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        origin: 'https://acme.example',
      },
      body: JSON.stringify({ title: 'Anvil' }),
    }),
    send('https://globex.example/products', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        origin: 'https://globex.example',
      },
      body: JSON.stringify({ title: 'Hammock' }),
    }),
  ])

  expect(acmeCreate.status).toBe(201)
  expect(globexCreate.status).toBe(201)

  const [acmeList, globexList] = await Promise.all([
    send('https://acme.example/products', {
      headers: { accept: 'application/json' },
    }),
    send('https://globex.example/products', {
      headers: { accept: 'application/json' },
    }),
  ])

  expect(acmeList.status).toBe(200)
  expect(globexList.status).toBe(200)

  expect(await acmeList.json()).toMatchObject({
    indexPath: '/products',
    items: [{ title: 'Anvil' }],
  })

  expect(await globexList.json()).toMatchObject({
    indexPath: '/products',
    items: [{ title: 'Hammock' }],
  })
})

test('unknown hostname and missing paths return 404 outside the object', async () => {
  const unknownDomain = await send('https://unknown.example/products', {
    headers: { accept: 'application/json' },
  })

  expect(unknownDomain.status).toBe(404)

  expect(await unknownDomain.json()).toEqual({
    error: { code: 'record_not_found', message: 'Not found.' },
  })

  const unknownPath = await send('https://acme.example/not-in-block', {
    headers: { accept: 'application/json' },
  })

  expect(unknownPath.status).toBe(404)

  expect(await unknownPath.json()).toEqual({
    error: { code: 'route_not_found', message: 'Not found.' },
  })
})

test('function selector works inside a scope with params and async lookup', async () => {
  const created = await send('https://app.test/admin/shop-1/products', {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      origin: 'https://app.test',
    },
    body: JSON.stringify({ title: 'Wrench' }),
  })

  expect(created.status).toBe(201)

  const shop1 = await send('https://app.test/admin/shop-1/products', {
    headers: { accept: 'application/json' },
  })

  expect(await shop1.json()).toMatchObject({
    store: 'shop-1',
    selfPath: '/admin/shop-1/products',
    items: [{ title: 'Wrench' }],
  })

  const shop2 = await send('https://app.test/admin/shop-2/products', {
    headers: { accept: 'application/json' },
  })

  expect(await shop2.json()).toMatchObject({
    store: 'shop-2',
    items: [],
  })

  const missing = await send('https://app.test/admin/missing/products', {
    headers: { accept: 'application/json' },
  })

  expect(missing.status).toBe(404)

  const denied = await send('https://app.test/admin/denied/products', {
    headers: { accept: 'application/json' },
  })

  expect(denied.status).toBe(403)

  expect(await denied.json()).toEqual({
    rescued: 'application',
    message: 'denied outside',
  })
})

test('outer and inner middleware each run once in order and preserve headers', async () => {
  const response = await send('https://app.test/traced/check')
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ ok: true })

  expect(traceLog).toEqual([
    'outer:before',
    'inner:before',
    'handler',
    'inner:after',
    'outer:after',
  ])

  expect(response.headers.get('x-outer-before')).toBe('1')
  expect(response.headers.get('x-outer-after')).toBe('1')
  expect(response.headers.get('x-inner-before')).toBe('1')
  expect(response.headers.get('x-inner-after')).toBe('1')

  expect(response.headers.getSetCookie()).toEqual([
    'outer_before=1; Path=/',
    'inner_handler=2; Path=/',
  ])
})

test('forms show errors again, redirects work, and _method handles PATCH and DELETE', async () => {
  const browserAccept = 'text/html'

  // Invalid form submission re-renders new with errors and submitted value.
  const invalid = await send('https://acme.example/products', {
    method: 'POST',
    headers: {
      accept: browserAccept,
      'content-type': 'application/x-www-form-urlencoded',
      origin: 'https://acme.example',
    },
    body: new URLSearchParams({ title: '' }),
  })

  expect(invalid.status).toBe(422)
  const invalidHtml = await invalid.text()
  expect(invalidHtml).toContain('FORM name=title')
  expect(invalidHtml).toContain('Required')

  expect(invalidHtml).toContain(
    `store=${(await TenantStore.findBy({ domain: 'acme.example' })).id}`,
  )

  // Valid form POST redirects with 303 to show path.
  const created = await send('https://acme.example/products', {
    method: 'POST',
    headers: {
      accept: browserAccept,
      'content-type': 'application/x-www-form-urlencoded',
      origin: 'https://acme.example',
    },
    body: new URLSearchParams({ title: 'Hammer' }),
  })

  expect(created.status).toBe(303)
  const location = created.headers.get('location')
  expect(location).toMatch(/^\/products\/\d+$/)

  const show = await send(`https://acme.example${location}`, {
    headers: { accept: 'application/json' },
  })

  expect(await show.json()).toMatchObject({
    product: { title: 'Hammer' },
    selfPath: location,
  })

  // _method=PATCH in urlencoded body updates the record.
  const patched = await send(`https://acme.example${location}`, {
    method: 'POST',
    headers: {
      accept: browserAccept,
      'content-type': 'application/x-www-form-urlencoded',
      origin: 'https://acme.example',
    },
    body: new URLSearchParams({ _method: 'PATCH', title: 'Mallet' }),
  })

  expect(patched.status).toBe(303)
  expect(patched.headers.get('location')).toBe(location)

  const afterPatch = await send(`https://acme.example${location}`, {
    headers: { accept: 'application/json' },
  })

  expect(await afterPatch.json()).toMatchObject({
    product: { title: 'Mallet' },
  })

  // _method=DELETE in urlencoded body deletes the record.
  const deleted = await send(`https://acme.example${location}`, {
    method: 'POST',
    headers: {
      accept: browserAccept,
      'content-type': 'application/x-www-form-urlencoded',
      origin: 'https://acme.example',
    },
    body: new URLSearchParams({ _method: 'DELETE' }),
  })

  expect(deleted.status).toBe(303)
  expect(deleted.headers.get('location')).toBe('/products')

  const afterDelete = await send(`https://acme.example${location}`, {
    headers: { accept: 'application/json' },
  })

  expect(afterDelete.status).toBe(404)
})

test('blocks cross-site posts before entering the object and allows webhooks without origin', async () => {
  const blocked = await send('https://acme.example/products', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      origin: 'https://evil.example',
    },
    body: new URLSearchParams({ title: 'Blocked' }),
  })

  expect(blocked.status).toBe(403)

  const webhook = await send('https://acme.example/products', {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ title: 'Webhook' }),
  })

  expect(webhook.status).toBe(201)
})

test('supports multipart uploads, _method in query string, and large bodies', async () => {
  const payload = new Uint8Array(1_500_000)
  payload[0] = 42
  payload[payload.length - 1] = 99

  for (const method of ['PATCH', 'DELETE'] as const) {
    const form = new FormData()
    form.append('label', `multipart-${method}`)
    form.append('file', new File([payload], 'big.bin'))

    const response = await send(
      `https://acme.example/diag/upload?_method=${method}`,
      {
        method: 'POST',
        headers: { origin: 'https://acme.example' },
        body: form,
      },
    )

    expect(response.status).toBe(200)

    expect(await response.json()).toEqual({
      method,
      label: `multipart-${method}`,
      name: 'big.bin',
      size: payload.byteLength,
      first: 42,
      last: 99,
    })
  }
})

test('forwards a body that middleware or the selector already read', async () => {
  const app = routes((r) => {
    r.use('/read-by-middleware', async (c, next) => {
      await c.req.json()
      await next()
    })

    r.inside(
      Store,
      async (c) => {
        const { store } = await c.req.json<{ store: string }>()

        return Store.named(store)
      },
      (r) => {
        r.post('/read-by-middleware', async (c) => c.json(await c.req.json()))
        r.post('/read-by-selector', async (c) => c.json(await c.req.json()))
      },
    )
  })

  const body = { store: 'chosen', color: 'blue' }

  for (const path of ['/read-by-middleware', '/read-by-selector']) {
    const response = await app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })

    expect(await response.json()).toEqual(body)
  }
})

test('keeps the cookies, headers and status text of both sides', async () => {
  const app = routes((r) => {
    r.use('/leave', async (c, next) => {
      c.res.headers.append('set-cookie', 'mode=old')
      c.res.headers.set('vary', 'Origin')
      c.header('x-outer', 'yes')
      await next()
    })

    r.inside(
      Store,
      () => Store.named('cookies'),
      (r) => {
        r.get('/leave', () => {
          const headers = new Headers({ location: '/', vary: 'Accept' })
          headers.append('set-cookie', 'mode=new')
          headers.append('set-cookie', 'mode=old')

          return new Response(null, {
            status: 303,
            statusText: 'Go home',
            headers,
          })
        })
      },
    )
  })

  const response = await app.request('/leave')
  expect(response.status).toBe(303)
  expect(response.statusText).toBe('Go home')
  expect(response.body).toBeNull()
  expect(response.headers.get('location')).toBe('/')
  expect(response.headers.get('x-outer')).toBe('yes')
  expect(response.headers.get('vary')).toBe('Origin, Accept')

  expect(response.headers.getSetCookie()).toEqual([
    'mode=old',
    'mode=new',
    'mode=old',
  ])
})

test('gives jobs the name of an object that an ID opened first', async () => {
  const namespace = exports.Store
  const id = namespace.idFromString(String(namespace.idFromName('by-id')))

  const name = await runInDurableObject(
    namespace.get(id),
    (_wrapper, { id }) => id.name,
  )

  expect(name).toBeUndefined()

  const app = routes((r) => {
    r.inside(
      Store,
      () => Store.named('by-id'),
      (r) => {
        r.get('/job-object', (c) => c.json(jobObjects(Store).current()))
      },
    )
  })

  const response = await app.request('/job-object')
  expect(await response.json()).toEqual({ class: 'Store', name: 'by-id' })
})

test('refuses a job when the forwarded name opens another object', async () => {
  routes((r) => {
    r.inside(
      Store,
      () => Store.named('unused'),
      (r) => {
        r.get('/forged-job', (c) => {
          try {
            return c.json(jobObjects(Store).current())
          } catch (error) {
            return c.text(String(error))
          }
        })
      },
    )
  })

  const namespace = exports.Store
  const stub = namespace.get(namespace.newUniqueId())

  const response = (await Reflect.apply(
    Reflect.get(stub, '~piston:request'),
    stub,
    [
      { route: 'GET /forged-job', name: 'victim' },
      new Request('https://app.test/forged-job'),
    ],
  )) as Response

  expect(await response.text()).toContain(
    "Store.named('victim') opens a different object",
  )
})

test('streams request bodies into the object without buffering', async () => {
  const encoder = new TextEncoder()
  const { readable, writable } = new TransformStream<Uint8Array>()
  const writer = writable.getWriter()

  const responsePromise = send('https://acme.example/diag/stream-in', {
    method: 'POST',
    headers: {
      'content-type': 'text/plain',
      origin: 'https://acme.example',
    },
    body: readable,
  })

  await writer.write(encoder.encode('chunk-1'))

  // The controller inside the object must receive chunk-1 before chunk-2 is written.
  await vi.waitFor(() => expect(firstRequestChunk).toBe('chunk-1'))

  await writer.write(encoder.encode('chunk-2'))
  await writer.close()

  const response = await responsePromise
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ chunks: ['chunk-1', 'chunk-2'] })
})

test('streams response bodies out of the object without buffering', async () => {
  const response = await send('https://acme.example/diag/stream-out')
  expect(response.status).toBe(200)

  const reader = response.body?.getReader()

  if (reader === undefined) throw new Error('Expected a response body stream.')

  const decoder = new TextDecoder()
  const first = await reader.read()
  expect(first.done).toBe(false)
  expect(decoder.decode(first.value)).toBe('first-chunk\n')

  allowSecondResponseChunk()

  const second = await reader.read()
  expect(second.done).toBe(false)
  expect(decoder.decode(second.value)).toBe('second-chunk\n')

  const end = await reader.read()
  expect(end.done).toBe(true)
})

test('passes c.env, request.cf, multiple set-cookie headers, HEAD and c.executionCtx.waitUntil', async () => {
  const envCf = await send('https://acme.example/diag/env-cf?q=hello', {
    cf: { colo: 'IAD', country: 'US' },
  } as RequestInit)

  expect(envCf.status).toBe(200)

  expect(await envCf.json()).toEqual({
    appName: 'piston-inside',
    query: 'hello',
    cf: { colo: 'IAD', country: 'US' },
  })

  const cookies = await send('https://acme.example/diag/cookies')
  expect(cookies.status).toBe(200)

  expect(cookies.headers.getSetCookie()).toEqual([
    'inner_one=1; Path=/',
    'inner_two=2; Path=/',
  ])

  const head = await send('https://acme.example/diag/head', { method: 'HEAD' })
  expect(head.status).toBe(200)
  expect(head.headers.get('x-inside-head')).toBe('yes')
  expect(head.headers.getSetCookie()).toEqual(['head_cookie=1; Path=/'])
  expect(await head.text()).toBe('')

  const waitUntil = await send(
    'https://acme.example/diag/wait-until?title=bg-item',
    {
      method: 'POST',
      headers: { origin: 'https://acme.example' },
    },
  )

  expect(waitUntil.status).toBe(202)
  await waitUntilDone.get('bg-item')

  const listed = await send('https://acme.example/products', {
    headers: { accept: 'application/json' },
  })

  expect(await listed.json()).toMatchObject({
    items: [{ title: 'bg-item' }],
  })
})

test('handles client disconnect when cancelling a response stream or aborting a request', async () => {
  const response = await send('https://acme.example/diag/stream-out')
  const reader = response.body?.getReader()

  if (reader === undefined) throw new Error('Expected a response body stream.')

  const first = await reader.read()
  expect(first.done).toBe(false)

  await reader.cancel('client-gone')
  await vi.waitFor(() => expect(responseStreamCancelled).toBe(true))

  const outerController = new AbortController()

  const outerPending = send('https://acme.example/diag/outer-abort', {
    signal: outerController.signal,
  }).catch(() => null)

  await new Promise((resolve) => setTimeout(resolve, 20))
  outerController.abort('client-aborted')
  await outerPending

  await vi.waitFor(() => expect(outerSignalAborted).not.toBeUndefined())

  const controller = new AbortController()

  const pending = send('https://acme.example/diag/abort', {
    signal: controller.signal,
  }).catch((error: unknown) => error)

  await new Promise((resolve) => setTimeout(resolve, 20))
  controller.abort('client-aborted')
  const abortResult = await pending
  expect(abortResult).toBeInstanceOf(Error)
  expect((abortResult as Error).message).toBe('client-aborted')

  await vi.waitFor(() => expect(requestSignalAborted).not.toBeUndefined())

  // Cloudflare RPC does not forward Request.signal aborts into the object;
  // cancelling a streamed response body does propagate (verified above).
  expect({ outerSignalAborted, requestSignalAborted }).toEqual({
    outerSignalAborted: true,
    requestSignalAborted: false,
  })

  // The object stays healthy after a disconnected client.
  const after = await send('https://acme.example/products', {
    headers: { accept: 'application/json' },
  })

  expect(after.status).toBe(200)
})

test('runs rescue inside the object for controller and application errors', async () => {
  const controllerRescued = await send(
    'https://acme.example/diag/rescue/controller',
    { headers: { accept: 'application/json' } },
  )

  expect(controllerRescued.status).toBe(418)
  expect(await controllerRescued.json()).toEqual({ rescued: 'controller' })

  const appRescued = await send(
    'https://acme.example/diag/rescue/application',
    { headers: { accept: 'application/json' } },
  )

  expect(appRescued.status).toBe(403)

  expect(await appRescued.json()).toEqual({
    rescued: 'application',
    message: 'denied inside',
  })

  const missing = await send('https://acme.example/diag/rescue/missing', {
    headers: { accept: 'application/json' },
  })

  expect(missing.status).toBe(404)

  const unexpected = await send('https://acme.example/diag/rescue/boom', {
    headers: { accept: 'application/json' },
  })

  expect(unexpected.status).toBe(500)
  expect(await unexpected.text()).not.toContain('unexpected inside boom')
})

test('rejects WebSocket upgrades through r.inside with a message naming channels', async () => {
  const response = await send('https://acme.example/diag/ws', {
    headers: {
      upgrade: 'websocket',
      connection: 'Upgrade',
      accept: 'application/json',
    },
  })

  expect(response.status).toBe(501)

  expect(await response.json()).toMatchObject({
    error: {
      message: expect.stringMatching(/WebSocket.*r\.inside.*r\.channel/i),
    },
  })
})

test('follows a renamed store and answers 404 once it is destroyed', async () => {
  const acme = await TenantStore.findBy({ domain: 'acme.example' })
  await acme.add('Kept')
  const renamed = await acme.rename({ domain: 'new.example' })

  const init = { headers: { accept: 'application/json' } }
  const response = await send('https://new.example/products', init)
  expect(JSON.stringify(await response.json())).toContain('Kept')
  expect((await send('https://acme.example/products', init)).status).toBe(404)

  await renamed.destroy()
  expect((await send('https://new.example/products', init)).status).toBe(404)
})

test('refuses to destroy an object from code that runs in it', async () => {
  const acme = await TenantStore.findBy({ domain: 'acme.example' })
  await acme.add('Kept')

  const app = routes((r) => {
    r.inside(
      TenantStore,
      () => TenantStore.findBy({ domain: 'acme.example' }),
      (r) => {
        r.post('/close/:id', async (c) => {
          await (await TenantStore.find(c.req.param('id'))).destroy()

          return c.text('Closed')
        })
      },
    )
  })

  const response = await app.request(`/close/${acme.id}`, { method: 'POST' })
  expect(response.status).toBe(500)

  await expect(acme.close('acme.example')).rejects.toThrow(
    'A TenantStore cannot destroy itself',
  )

  const listed = await send('https://acme.example/products', {
    headers: { accept: 'application/json' },
  })

  expect(JSON.stringify(await listed.json())).toContain('Kept')

  // One object can still destroy another.
  const globex = await TenantStore.findBy({ domain: 'globex.example' })

  expect(
    (await app.request(`/close/${globex.id}`, { method: 'POST' })).status,
  ).toBe(200)

  await expect(TenantStore.find(globex.id)).rejects.toMatchObject({
    name: 'RecordNotFound',
  })
})

test('finds the routes that an object shares with a newer Worker', async () => {
  routes((r) => {
    r.inside(
      Store,
      () => Store.named('shared'),
      (r) => {
        r.get('/in-both-versions', (c) => c.text('first block'))
      },
    )

    r.inside(
      Store,
      () => Store.named('shared'),
      (r) => {
        r.get('/in-both-versions', (c) => c.text('second block'))
      },
    )
  })

  const ask = async (route: string): Promise<Response> => {
    const stub = exports.Store.getByName('shared')

    return await Reflect.apply(Reflect.get(stub, '~piston:request'), stub, [
      { route, name: 'shared' },
      new Request('https://app.test/in-both-versions'),
    ])
  }

  expect(await (await ask('GET /in-both-versions')).text()).toBe('first block')

  await expect(ask('GET /only-in-the-new-version')).rejects.toThrow(
    'has no route GET /only-in-the-new-version in r.inside(Store)',
  )
})

test('keeps the transport off the client methods and leaves native fetch untouched', async () => {
  const client = Store.named('plain')
  expect(Object.keys(client)).not.toContain('~piston:request')
  expect('~piston:request' in client).toBe(false)

  const acme = await TenantStore.findBy({ domain: 'acme.example' })
  await acme.add('Direct')

  const nativeStub = exports.TenantStore.getByName(acme.id)
  const nativeResponse = await nativeStub.fetch('https://acme.example/')
  expect(nativeResponse.status).toBe(200)
  expect(await nativeResponse.json()).toMatchObject([{ title: 'Direct' }])
})

test('validates startup errors for non-objects, nested r.inside and bad selectors', () => {
  class PlainClass {}

  expect(() =>
    routes((r) => {
      r.inside(
        PlainClass,
        // @ts-expect-error PlainClass is not a Durable Object.
        () => Store.get(),
        () => {},
      )
    }),
  ).toThrow(/PlainClass.*Durable Object/)

  expect(() =>
    routes((r) => {
      r.inside(
        Product,
        // @ts-expect-error Product is a model, not a Durable Object.
        () => Store.get(),
        () => {},
      )
    }),
  ).toThrow(/Product.*Durable Object/)

  expect(() =>
    routes((r) => {
      r.inside(
        Controller,
        // @ts-expect-error Controller is not a Durable Object.
        () => Store.get(),
        () => {},
      )
    }),
  ).toThrow(/Controller.*Durable Object/)

  expect(() =>
    routes((r) => {
      r.inside(
        DurableObject,
        // @ts-expect-error DurableObject base class cannot be used directly.
        () => Store.get(),
        () => {},
      )
    }),
  ).toThrow(/DurableObject.*Durable Object/)

  expect(() =>
    routes((r) => {
      r.inside(
        Store,
        () => Store.get(),
        (r) => {
          r.inside(
            Counter,
            () => Counter.get(),
            () => {},
          )
        },
      )
    }),
  ).toThrow(/nested/i)

  expect(() =>
    routes((r) => {
      // @ts-expect-error Counter has no findBy().
      r.inside(Counter, { by: 'domain' }, () => {})
    }),
  ).toThrow(/Counter.*static lookup/)
})

test('routesOf lists controllers and named handlers inside r.inside', () => {
  function pingHandler(c: { text(value: string): Response }) {
    return c.text('pong')
  }

  const app = routes((r) => {
    r.inside(TenantStore, { by: 'domain' }, (r) => {
      r.get('/products', ProductsController, 'index')
      r.get('/ping', pingHandler)
      r.get('/anon', (c) => c.text('ok'))
    })
  })

  expect(routesOf(app)).toEqual([
    {
      method: 'GET',
      path: '/products',
      controller: 'ProductsController',
      action: 'index',
    },
    { method: 'GET', path: '/ping', handler: 'pingHandler' },
    { method: 'GET', path: '/anon', handler: null },
  ])
})
