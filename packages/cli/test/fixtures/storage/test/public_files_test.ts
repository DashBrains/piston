import { env, exports } from 'cloudflare:workers'
import { Hono } from 'hono'
import { expect, test, vi } from 'vitest'

function publicRequest(path: string, init?: RequestInit): Promise<Response> {
  return exports.default.fetch(new Request(`https://app.test${path}`, init))
}

test('the test, controller and view resolve the same public URL', async () => {
  const invoice = await Invoice.create({
    number: '7',
    pdf: sampleFile('application/pdf'),
    note: sampleFile('text/plain', 'résumé.txt'),
  })

  const note = invoice.note

  if (note === null) throw new Error('The invoice has no note.')

  const url = note.url()
  expect(note.key).toMatch(/^public\/invoices\/note\/[0-9a-f-]{36}$/)
  expect(url).toBe(note.key?.replace(/^public/, '/media'))

  expect(invoice.toJSON().note).toEqual({
    name: 'résumé.txt',
    type: 'text/plain',
    size: note.size,
    url,
  })

  expect(invoice.toJSON().pdf).toStrictEqual({
    name: invoice.pdf.name,
    type: invoice.pdf.type,
    size: invoice.pdf.size,
  })

  expect(invoice.pdf).not.toHaveProperty('url')

  expect(await (await request.json.get('/invoices/1/note-url')).json()).toEqual(
    { url },
  )

  expect(await (await request.get('/invoices/1/edit')).text()).toContain(
    `href="${url}"`,
  )

  const stored = await bucket().head(note.key ?? '')
  expect(stored?.httpMetadata?.contentType).toBe('text/plain')

  expect(stored?.httpMetadata?.contentDisposition).toContain(
    "filename*=UTF-8''r%C3%A9sum%C3%A9.txt",
  )

  const head = await publicRequest(url, { method: 'HEAD' })
  expect(head.status).toBe(200)
  expect(head.body).toBeNull()

  expect(head.headers.get('cache-control')).toBe(
    'public, max-age=31536000, immutable',
  )

  expect(head.headers.get('content-type')).toBe('application/octet-stream')
  expect(head.headers.get('content-disposition')).toMatch(/^attachment; /)
  expect(head.headers.get('x-content-type-options')).toBe('nosniff')
  expect(head.headers.get('content-length')).toBe(String(note.size))

  const partial = await publicRequest(url, { headers: { range: 'bytes=0-5' } })
  expect(partial.status).toBe(206)

  expect(partial.headers.get('cache-control')).toBe(
    head.headers.get('cache-control'),
  )

  expect(partial.headers.get('content-range')).toBe(`bytes 0-5/${note.size}`)
  expect(new TextDecoder().decode(await partial.arrayBuffer())).toBe('Sample')

  const unsatisfiable = await publicRequest(url, {
    headers: { range: 'bytes=1000-' },
  })

  expect(unsatisfiable.status).toBe(416)
  expect(unsatisfiable.headers.get('cache-control')).toBe('no-store')

  expect(unsatisfiable.headers.get('content-range')).toBe(
    `bytes */${note.size}`,
  )

  const cached = await publicRequest(url, {
    headers: { 'if-none-match': head.headers.get('etag') ?? '' },
  })

  expect(cached.status).toBe(304)

  expect(cached.headers.get('cache-control')).toBe(
    head.headers.get('cache-control'),
  )

  expect(cached.body).toBeNull()

  const changed = await publicRequest(url, {
    method: 'HEAD',
    headers: { 'if-match': '"different"' },
  })

  expect(changed.status).toBe(412)
  expect(changed.headers.get('cache-control')).toBe('no-store')
  expect(changed.body).toBeNull()

  await invoice.update({ note: sampleFile() })
  expect(invoice.note?.url()).not.toBe(url)
  expect((await publicRequest(url)).status).toBe(404)
})

test('a Durable Object has the public URL and deletes files of both visibilities when destroyed', async () => {
  const north = await Gallery.create({ name: 'north' })
  const south = await Gallery.create({ name: 'south' })
  const image = sampleFile('image/png')

  await request.post('/galleries/north/photos', { image, previewImage: image })
  await request.post('/galleries/south/photos', { image, previewImage: image })

  const northURL = await north.previewURL(1)
  const southURL = await south.previewURL(1)

  if (northURL === undefined || southURL === undefined)
    throw new Error('The galleries have no previews.')

  expect(northURL).toMatch(
    /^\/media\/objects\/[a-f0-9]{64}\/photos\/preview_image\/[a-f0-9-]{36}$/,
  )

  expect(northURL).not.toBe(southURL)
  const photo = await north.photo(1)
  const imageDetails = { name: image.name, type: image.type, size: image.size }
  expect(photo.image).toStrictEqual(imageDetails)
  expect(photo.previewImage).toStrictEqual({ ...imageDetails, url: northURL })

  const reply = await publicRequest(northURL)
  expect(reply.status).toBe(200)

  expect(reply.headers.get('cache-control')).toBe(
    'public, max-age=31536000, immutable',
  )

  expect(reply.headers.get('content-type')).toBe('image/png')
  expect(reply.headers.get('content-disposition')).toMatch(/^inline; /)
  expect(await reply.arrayBuffer()).toEqual(await image.arrayBuffer())
  const { objects } = await bucket().list()

  const southScope =
    southURL.match(/^\/media\/(objects\/[a-f0-9]{64}\/)/)?.[1] ?? ''

  const southPrivate = objects.find(({ key }) =>
    key.startsWith(`${southScope}files/`),
  )

  expect(southPrivate).toBeDefined()
  expect((await publicRequest(`/media/${southPrivate?.key}`)).status).toBe(404)

  expect(
    (await publicRequest(`/media/${southPrivate?.key.replace('/files/', '/')}`))
      .status,
  ).toBe(404)

  expect(
    (
      await publicRequest(
        `/media/${southPrivate?.key.replace('/files/', '%2ffiles%2f')}`,
      )
    ).status,
  ).toBe(404)

  await north.destroy()

  expect((await publicRequest(northURL)).status).toBe(404)
  const kept = await publicRequest(southURL)
  expect(kept.status).toBe(200)
  await kept.body?.cancel()
  const remaining = await bucket().list()

  expect(remaining.objects.map(({ key }) => key)).toEqual([
    southPrivate?.key,
    southURL.replace('/media/', '').replace('/photos/', '/public/photos/'),
  ])
})

test('wrong public paths return the application 404 and cannot read private keys', async () => {
  const invoice = await Invoice.create({
    number: '7',
    pdf: sampleFile('application/pdf'),
  })

  const privateKey = invoice.pdf.key ?? ''
  const apparentURL = privateKey.replace(/^files/, '/media')
  const id = crypto.randomUUID()

  for (const path of [
    '/media',
    '/media/',
    '/elsewhere/invoices/pdf/' + id,
    '/media/public/invoices/pdf/' + id,
    '/media/invoices/pdf/' + id + '/',
    '/media/invoices/pdf/' + id + '/extra',
    '/media/invoices/pdf/not-a-uuid',
    '/media/invoices/pdf./' + id,
    '/media/invoices/%2epdf/' + id,
    '/media/../' + privateKey,
    '/media/%2e%2e/' + privateKey,
    '/media/' + privateKey,
    '/media/' + encodeURIComponent(privateKey),
    '/media/' + encodeURIComponent(encodeURIComponent(privateKey)),
    '/media/invoices%2fpdf/' + id,
    apparentURL,
  ]) {
    const response = await publicRequest(path, {
      headers: { accept: 'application/json' },
    })

    expect(response.status, path).toBe(404)
    expect(response.headers.get('content-type')).toMatch(/application\/json/)
    await response.body?.cancel()
  }

  expect((await publicRequest(apparentURL, { method: 'HEAD' })).status).toBe(
    404,
  )
})

test('plain Hono supports the default mount and passes through other requests', async () => {
  const invoice = await Invoice.create({
    number: '7',
    pdf: sampleFile('application/pdf'),
    note: sampleFile(),
  })

  const app = new Hono()
  app.use(publicFiles())
  app.post('/files/*', (c) => c.text('written'))
  app.get('/files-elsewhere', (c) => c.text('outside'))

  try {
    const url = invoice.note?.url() ?? ''
    expect(url).toMatch(/^\/files\/invoices\/note\//)

    expect(
      new TextDecoder().decode(await (await app.request(url)).arrayBuffer()),
    ).toBe(await sampleFile().text())

    expect(await (await app.request(url, { method: 'POST' })).text()).toBe(
      'written',
    )

    expect(await (await app.request('/files-elsewhere')).text()).toBe('outside')
  } finally {
    publicFiles('/media')
  }
})

test.each([
  '',
  '/',
  'media',
  '/media/',
  '/v1//media',
  '/v1/../media',
  '/media?x=1',
])('rejects the mount path %j', (path) => {
  expect(() => publicFiles(path)).toThrow(TypeError)
})

test('plain Hono can mount public files under /v1/media', async () => {
  const invoice = await Invoice.create({
    number: '7',
    pdf: sampleFile('application/pdf'),
    note: sampleFile(),
  })

  const app = new Hono()
  app.use(publicFiles('/v1/media'))

  try {
    const url = invoice.note?.url() ?? ''
    expect(url).toMatch(/^\/v1\/media\/invoices\/note\//)
    const reply = await app.request(url)
    expect(reply.status).toBe(200)

    expect(new TextDecoder().decode(await reply.arrayBuffer())).toBe(
      await sampleFile().text(),
    )

    expect((await app.request(url.replace('/v1', ''))).status).toBe(404)
  } finally {
    publicFiles('/media')
  }
})

test('serving a public file does not query D1', async () => {
  const invoice = await Invoice.create({
    number: '7',
    pdf: sampleFile('application/pdf'),
    note: sampleFile(),
  })

  const prepare = vi.spyOn(env.DB, 'prepare')

  try {
    const reply = await publicRequest(invoice.note?.url() ?? '')
    expect(reply.status).toBe(200)
    await reply.body?.cancel()
    expect(prepare).not.toHaveBeenCalled()
  } finally {
    prepare.mockRestore()
  }
})
