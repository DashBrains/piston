import {
  ApplicationError,
  Controller,
  type Form,
  type RouteBuilder,
  pathTo,
} from '@pistonjs/core'
import { Model, RecordNotFound, string } from '@pistonjs/database'
import { type ObjectMigration } from '@pistonjs/database/objects'
import { Product, Store } from './store.js'
import { DurableObject } from '@pistonjs/objects'

export class InsideDenied extends ApplicationError {
  static override readonly status = 403
}

type Text = ReturnType<typeof string>
type RequiredText = ReturnType<Text['required']>

const CatalogItemModel: ReturnType<
  typeof Model.fields<
    typeof Model,
    { title: ReturnType<RequiredText['unique']> }
  >
> = Model.fields({
  title: string().required().unique(),
})

export class CatalogItem extends CatalogItemModel {}

export const tenantStoreMigrations = [
  {
    name: '20261231080000_create_catalog_items.sql',
    queries: [
      'CREATE TABLE catalog_items (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)',
    ],
  },
] satisfies readonly ObjectMigration[]

export class TenantStore extends DurableObject {
  static readonly lookup = ['domain'] as const
  static override models = [CatalogItem]
  static suspended = false

  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env)

    if (TenantStore.suspended) throw new InsideDenied('Tenant suspended.')
  }

  add(title: string): Promise<CatalogItem> {
    return CatalogItem.create({ title })
  }

  async close(domain: string): Promise<void> {
    await (await TenantStore.findBy({ domain })).destroy()
  }

  override async fetch(): Promise<Response> {
    return Response.json(await CatalogItem.order('id'))
  }
}

export const traceLog: string[] = []
export const waitUntilDone = new Map<string, Promise<void>>()

// Shared flags to prove true streaming without crossing DO I/O contexts.
export let firstRequestChunk: string | undefined
export let releaseSecondResponseChunk = false
export let responseStreamCancelled = false
export let outerSignalAborted: boolean | undefined
export let requestSignalAborted: boolean | undefined

export function resetInsideTestState(): void {
  traceLog.length = 0
  waitUntilDone.clear()
  firstRequestChunk = undefined
  releaseSecondResponseChunk = false
  responseStreamCancelled = false
  outerSignalAborted = undefined
  requestSignalAborted = undefined
}

export function allowSecondResponseChunk(): void {
  releaseSecondResponseChunk = true
}

class ApplicationController extends Controller {
  override rescue(error: unknown): Response | Promise<Response> {
    if (error instanceof InsideDenied) {
      return this.c.json(
        { rescued: 'application', message: error.message },
        403,
      )
    }

    return super.rescue(error)
  }
}

function productFormView({
  form,
}: {
  readonly form: Form<CatalogItem>
}): string {
  const input = form.input('title')
  const errors = form.errors('title').join(', ')

  return `FORM name=${input.name} value=${input.value ?? ''} errors=${errors} store=${TenantStore.current().id}`
}

export class ProductsController extends ApplicationController {
  async index(): Promise<Response> {
    const items = await CatalogItem.order('id')

    return this.c.json({
      items,
      indexPath: pathTo(ProductsController, 'index'),
    })
  }

  new(): Promise<Response> {
    return this.render(productFormView, { form: this.form(CatalogItem) })
  }

  async create(): Promise<Response> {
    const input = await this.params.permit(CatalogItem, 'title')
    const product = await CatalogItem.create(input)

    if (this.wantsHtml) {
      return this.redirect(pathTo(ProductsController, 'show', product.id))
    }

    return this.json(product, 201)
  }

  async show(): Promise<Response> {
    const product = await CatalogItem.find(this.c.req.param('id') ?? '')

    return this.c.json({
      product,
      selfPath: pathTo(ProductsController, 'show', product.id),
    })
  }

  async edit(): Promise<Response> {
    const product = await CatalogItem.find(this.c.req.param('id') ?? '')

    return this.render(productFormView, { form: this.form(product) })
  }

  async update(): Promise<Response> {
    const product = await CatalogItem.find(this.c.req.param('id') ?? '')
    const input = await this.params.permit(product, 'title')
    await product.update(input)

    if (this.wantsHtml) {
      return this.redirect(pathTo(ProductsController, 'show', product.id))
    }

    return this.c.json(product)
  }

  async destroy(): Promise<Response> {
    const product = await CatalogItem.find(this.c.req.param('id') ?? '')
    await product.destroy()

    if (this.wantsHtml) {
      return this.redirect(pathTo(ProductsController, 'index'))
    }

    return this.c.body(null, 204)
  }
}

export class AdminProductsController extends ApplicationController {
  async index(): Promise<Response> {
    const store = this.c.req.param('store') ?? ''
    const items = await Product.order('id')

    return this.c.json({
      store,
      items,
      selfPath: pathTo(AdminProductsController, 'index', store),
    })
  }

  async create(): Promise<Response> {
    const input = await this.params.permit(Product, 'title')
    const product = await Product.create(input)

    return this.json(product, 201)
  }
}

export class DiagnosticsController extends ApplicationController {
  override rescue(error: unknown): Response | Promise<Response> {
    if (error instanceof Error && error.message === 'controller-rescue') {
      return this.c.json({ rescued: 'controller' }, 418)
    }

    return super.rescue(error)
  }

  envAndCf(): Response {
    const cf = this.c.req.raw.cf as Record<string, unknown> | undefined

    return this.c.json({
      appName: this.c.env.APP_NAME,
      query: this.c.req.query('q') ?? null,
      cf: cf === undefined ? null : { colo: cf.colo, country: cf.country },
    })
  }

  sendCookies(): Response {
    this.c.header('set-cookie', 'inner_one=1; Path=/', { append: true })
    this.c.header('set-cookie', 'inner_two=2; Path=/', { append: true })

    return this.c.text('cookies-ok')
  }

  headInfo(): Response {
    this.c.header('x-inside-head', 'yes')
    this.c.header('set-cookie', 'head_cookie=1; Path=/', { append: true })

    return this.c.text('body-for-get-only')
  }

  waitUntilAction(): Response {
    const title = this.c.req.query('title') ?? 'from-wait-until'

    const work = (async () => {
      await new Promise((resolve) => setTimeout(resolve, 25))
      await CatalogItem.create({ title })
    })()

    this.c.executionCtx.waitUntil(work)
    waitUntilDone.set(title, work)

    return this.c.json({ scheduled: title }, 202)
  }

  async uploadMultipart(): Promise<Response> {
    const form = await this.c.req.formData()
    const file = form.get('file')
    const label = form.get('label')

    if (!(file instanceof File)) {
      return this.c.json({ error: 'no file' }, 400)
    }

    const bytes = new Uint8Array(await file.arrayBuffer())

    return this.c.json({
      method: this.c.req.method,
      label,
      name: file.name,
      size: bytes.byteLength,
      first: bytes[0],
      last: bytes[bytes.byteLength - 1],
    })
  }

  async streamUpload(): Promise<Response> {
    const reader = this.c.req.raw.body?.getReader()

    if (reader === undefined) return this.c.text('no body', 400)

    const decoder = new TextDecoder()
    const chunks: string[] = []

    while (true) {
      const { done, value } = await reader.read()

      if (done) break

      const text = decoder.decode(value, { stream: true })
      chunks.push(text)

      if (firstRequestChunk === undefined) firstRequestChunk = text
    }

    return this.c.json({ chunks })
  }

  streamResponse(): Response {
    const encoder = new TextEncoder()

    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(encoder.encode('first-chunk\n'))

        while (!releaseSecondResponseChunk && !responseStreamCancelled) {
          await new Promise((resolve) => setTimeout(resolve, 5))
        }

        if (responseStreamCancelled) return

        controller.enqueue(encoder.encode('second-chunk\n'))
        controller.close()
      },
      cancel() {
        responseStreamCancelled = true
      },
    })

    return new Response(body, {
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    })
  }

  async watchAbort(): Promise<Response> {
    const signal = this.c.req.raw.signal

    if (signal.aborted) {
      requestSignalAborted = true

      return this.c.text('already aborted')
    }

    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        requestSignalAborted = false
        resolve()
      }, 150)

      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer)
          requestSignalAborted = true
          resolve()
        },
        { once: true },
      )
    })

    return this.c.text('done')
  }

  triggerRescue(): never {
    const kind = this.c.req.param('kind')

    if (kind === 'controller') throw new Error('controller-rescue')
    if (kind === 'application') throw new InsideDenied('denied inside')
    if (kind === 'missing') throw new RecordNotFound('Product', 999)

    throw new Error('unexpected inside boom')
  }

  concurrentRead(): Promise<Response> {
    return CatalogItem.order('id').then((items) => this.c.json(items))
  }
}

export function drawInsideRoutes(r: RouteBuilder): void {
  r.use('/traced/*', async (c, next) => {
    traceLog.push('outer:before')
    c.header('x-outer-before', '1')
    c.header('set-cookie', 'outer_before=1; Path=/', { append: true })
    await next()
    traceLog.push('outer:after')
    c.header('x-outer-after', '1')
  })

  r.get('/diag/outer-abort', async (c) => {
    const signal = c.req.raw.signal

    if (signal.aborted) {
      outerSignalAborted = true

      return c.text('already aborted')
    }

    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        outerSignalAborted = false
        resolve()
      }, 150)

      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer)
          outerSignalAborted = true
          resolve()
        },
        { once: true },
      )
    })

    return c.text('done')
  })

  // Domain-based selection using `{ by: 'domain' }`.
  r.inside(TenantStore, { by: 'domain' }, (r) => {
    r.resources(ProductsController)
    r.get('/diag/env-cf', DiagnosticsController, 'envAndCf')
    r.get('/diag/cookies', DiagnosticsController, 'sendCookies')
    r.get('/diag/head', DiagnosticsController, 'headInfo')
    r.post('/diag/wait-until', DiagnosticsController, 'waitUntilAction')
    r.post('/diag/upload', DiagnosticsController, 'uploadMultipart')
    r.patch('/diag/upload', DiagnosticsController, 'uploadMultipart')
    r.delete('/diag/upload', DiagnosticsController, 'uploadMultipart')
    r.post('/diag/stream-in', DiagnosticsController, 'streamUpload')
    r.get('/diag/stream-out', DiagnosticsController, 'streamResponse')
    r.get('/diag/abort', DiagnosticsController, 'watchAbort')
    r.get('/diag/rescue/:kind', DiagnosticsController, 'triggerRescue')
    r.get('/diag/concurrent', DiagnosticsController, 'concurrentRead')
    r.get('/diag/ws', (c) => c.text('ws-route'))
  })

  // Function selector inside a scope with parameter inference.
  r.scope('/admin/:store', (r) => {
    r.inside(
      Store,
      async (c) => {
        const name = c.req.param('store')

        if (name === 'missing') throw new RecordNotFound('Store', name)
        if (name === 'denied') throw new InsideDenied('denied outside')

        return Store.named(name)
      },
      (r) => {
        r.resources(AdminProductsController, { path: 'products' })
      },
    )
  })

  // Middleware order & single-run verification.
  r.scope('/traced', (r) => {
    r.inside(
      Store,
      () => Store.get(),
      (r) => {
        r.use(async (c, next) => {
          traceLog.push('inner:before')
          const store = Store.current()
          c.header('x-inner-before', '1')
          await next()

          if (Store.current() !== store)
            throw new Error('The running store changed.')

          traceLog.push('inner:after')
          c.header('x-inner-after', '1')
        })

        r.get('/check', (c) => {
          traceLog.push('handler')
          c.header('set-cookie', 'inner_handler=2; Path=/', { append: true })

          return c.json({ ok: true })
        })
      },
    )
  })
}
