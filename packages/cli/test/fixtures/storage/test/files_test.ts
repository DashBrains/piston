import { expect, expectTypeOf, test, vi } from 'vitest'

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function pdf(content: string, name = 'june.pdf'): File {
  return new File([`%PDF-1.7 ${content}`], name, { type: 'application/pdf' })
}

const json = { headers: { accept: 'application/json' } }

async function keys(): Promise<string[]> {
  const { objects } = await bucket().list()

  return objects.map(({ key }) => key)
}

test('a form upload is stored, sent back and replaced', async () => {
  const created = await request.post(
    '/invoices',
    { number: '7', pdf: pdf('first') },
    json,
  )

  expect(created.status).toBe(201)

  expect(await created.json()).toMatchObject({
    number: '7',
    pdf: { name: 'june.pdf', type: 'application/pdf', size: 14 },
    note: null,
  })

  const download = await request.get('/invoices/1/download')
  expect(download.status).toBe(200)
  expect(download.headers.get('content-type')).toBe('application/pdf')
  expect(download.headers.get('x-content-type-options')).toBe('nosniff')
  expect(download.headers.get('cache-control')).toBe('private, no-cache')
  expect(await download.text()).toBe('%PDF-1.7 first')

  const before = await keys()

  await request.patch('/invoices/1', { pdf: pdf('second') }, json)

  const after = await keys()
  expect(after).toHaveLength(1)
  expect(after).not.toEqual(before)

  const replaced = await request.get('/invoices/1/download')
  expect(await replaced.text()).toBe('%PDF-1.7 second')
})

test('a download supports a range and a browser copy', async () => {
  await Invoice.create({ number: '7', pdf: pdf('first') })

  const part = await request.get(
    '/invoices/1/download',
    {},
    { headers: { range: 'bytes=0-3' } },
  )

  expect(part.status).toBe(206)
  expect(part.headers.get('content-range')).toBe('bytes 0-3/14')
  expect(await part.text()).toBe('%PDF')

  const whole = await request.get('/invoices/1/download')
  await whole.body?.cancel()

  const again = await request.get(
    '/invoices/1/download',
    {},
    { headers: { 'if-none-match': whole.headers.get('etag') ?? '' } },
  )

  expect(again.status).toBe(304)
  expect(await again.text()).toBe('')
})

test('a POST action can return a download and set its content type', async () => {
  const note = new File(['paid'], 'note.txt', { type: 'text/plain' })
  await Invoice.create({ number: '7', pdf: pdf('first'), note })

  const reply = await request.json.post(
    '/invoices/1/download-note',
    {},
    {
      headers: { range: 'bytes=0-1', 'if-none-match': '*' },
    },
  )

  expect(reply.status).toBe(200)
  expect(reply.headers.get('content-type')).toBe('application/x-download')
  expect(reply.headers.get('content-disposition')).toMatch(/^attachment; /)
  expect(new TextDecoder().decode(await reply.arrayBuffer())).toBe('paid')
})

test('an edit form without a chosen file keeps the present one', async () => {
  await Invoice.create({ number: '7', pdf: pdf('first') })
  const before = await keys()

  await request.patch('/invoices/1', { number: '8', pdf: new File([], '') })

  const invoice = await Invoice.find(1)
  expect(invoice.number).toBe('8')
  expect(await invoice.pdf.text()).toBe('%PDF-1.7 first')
  expect(await keys()).toEqual(before)
})

test('the form offers the types of the field and requires a file once', async () => {
  const empty = await (await request.get('/invoices/new')).text()

  expect(empty).toMatch(
    /<input[^>]*name="pdf"[^>]*required=""[^>]*type="file" accept="application\/pdf,application\/x-pdf"/,
  )

  await Invoice.create({ number: '7', pdf: pdf('first') })
  const edit = await (await request.get('/invoices/1/edit')).text()
  expect(edit).toMatch(/<input[^>]*name="pdf"[^>]*type="file"/)
  expect(edit).not.toMatch(/<input[^>]*name="pdf"[^>]*required/)
})

test('a file of the wrong kind shows its error in the form', async () => {
  const image = new File([png], 'june.pdf', { type: 'application/pdf' })

  const response = await request.post('/invoices', { number: '7', pdf: image })

  await assertInvalid(response, 'pdf', 'Must be one of: application/pdf')
  const api = await request.post('/invoices', { number: '7', pdf: image }, json)
  await assertInvalid(api, 'pdf', 'Must be one of: application/pdf')
  expect(await keys()).toEqual([])
})

test('a failed edit asks for a chosen replacement file again', async () => {
  const invoice = await Invoice.create({ number: '7', pdf: pdf('original') })

  const response = await request.patch(`/invoices/${invoice.id}`, {
    number: '',
    pdf: pdf('replacement', 'replacement.pdf'),
  })

  const page = await response.text()

  expect(response.status).toBe(422)

  expect(page).toContain(
    '<input id="invoice_pdf" name="pdf" aria-describedby="invoice_pdf_error" type="file"',
  )

  expect(page).toContain('<p id="invoice_pdf_error">Choose the file again</p>')
  expect((await Invoice.find(invoice.id)).pdf.key).toBe(invoice.pdf.key)
})

test('an oversized upload shows its limit in the form and in JSON', async () => {
  const values = { number: '7', pdf: pdf('x'.repeat(1024 ** 2)) }

  await assertInvalid(
    await request.post('/invoices', values),
    'pdf',
    'Must be at most 1 MB',
  )

  await assertInvalid(
    await request.post('/invoices', values, json),
    'pdf',
    'Must be at most 1 MB',
  )

  expect(await keys()).toEqual([])
})

test('a JSON body cannot name a file of another record', async () => {
  const invoice = await Invoice.create({ number: '7', pdf: pdf('first') })

  const response = await request.json.post('/invoices', {
    number: '8',
    pdf: { key: invoice.pdf.key, name: 'a', type: 'b', size: 1 },
  })

  expect(response.status).toBe(422)
  expect(await Invoice.order('id')).toHaveLength(1)
})

test('a missing file in the bucket is an error, without file headers', async () => {
  await Invoice.create({ number: '7', pdf: pdf('first') })
  await bucket().delete(await keys())
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})

  const response = await request.get('/invoices/1/download', {}, json)

  expect(response.status).toBe(500)
  expect(response.headers.get('content-disposition')).toBeNull()
  log.mockRestore()
})

test('destroying a record deletes its files', async () => {
  const note = new File(['paid'], 'note.txt', { type: 'text/plain' })
  await Invoice.create({ number: '7', pdf: pdf('first'), note })
  expect(await keys()).toHaveLength(2)

  await request.delete('/invoices/1')

  expect(await keys()).toEqual([])
})

test('files inside an object carry its ID and go with it', async () => {
  const gallery = await Gallery.create({ name: 'north' })
  const other = await Gallery.create({ name: 'south' })
  const image = new File([png], 'cat.png', { type: 'image/png' })

  for (const name of ['north', 'south']) {
    const created = await request.post(
      `/galleries/${name}/photos`,
      { image },
      json,
    )

    expect(created.ok).toBe(true)
  }

  const shown = await request.get('/galleries/north/photos/1')
  expect(shown.headers.get('content-type')).toBe('image/png')
  expect(new Uint8Array(await shown.arrayBuffer())).toEqual(png)

  expect(await keys()).toHaveLength(2)
  await gallery.destroy()

  const [left, ...rest] = await keys()
  expect(left).toMatch(/^objects\/[0-9a-f]{64}\/files\/photos\/image\//)
  expect(rest).toEqual([])

  const kept = await request.get('/galleries/south/photos/1')
  expect(kept.status).toBe(200)
  await kept.body?.cancel()
  await other.destroy()
  expect(await keys()).toEqual([])
})

test('an object returns a record, a list and a file as data', async () => {
  const gallery = await Gallery.create({ name: 'north' })
  const image = new File([png], 'cat.png', { type: 'image/png' })
  await request.post('/galleries/north/photos', { image }, json)

  type ImageDetails = {
    readonly name: string
    readonly type: string
    readonly size: number
  }

  expectTypeOf<ReturnType<typeof gallery.image>>().toEqualTypeOf<
    Promise<ImageDetails>
  >()

  const photo = await gallery.photo(1)
  expectTypeOf(photo.image).toEqualTypeOf<ImageDetails>()

  expectTypeOf<ReturnType<typeof gallery.photos>>().toEqualTypeOf<
    Promise<(typeof photo)[]>
  >()

  const details = { name: 'cat.png', type: 'image/png', size: png.length }
  expect(photo).toMatchObject({ id: 1, image: details })
  expect(await gallery.photos()).toEqual([photo])
  expect(await gallery.image(1)).toEqual(details)
})

test('a channel and a timer can roll back a file removal inside the object', async () => {
  const gallery = await Gallery.create({ name: 'north' })
  const image = new File([png], 'cat.png', { type: 'image/png' })
  const created = await request.post('/galleries/north/photos', { image }, json)
  expect(created.status).toBe(200)
  const before = await keys()
  expect(before).toHaveLength(1)

  const client = await request.connect('/galleries/north/photos/live')

  try {
    client.send({ id: 1 })
    expect(await client.receive()).toEqual({ done: true })
    expect(await keys()).toEqual(before)
  } finally {
    await client.close()
  }

  await gallery.scheduleRemoval(1)
  await runTimers(Gallery, gallery.id)
  expect(await keys()).toEqual(before)

  const deleted = await request.delete('/galleries/north/photos/1')
  expect(deleted.status).toBe(204)
  expect(await keys()).toEqual([])
})
