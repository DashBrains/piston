import { expect, test, vi } from 'vitest'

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
    /<input[^>]*name="pdf"[^>]*required=""[^>]*type="file" accept="application\/pdf"/,
  )

  await Invoice.create({ number: '7', pdf: pdf('first') })
  const edit = await (await request.get('/invoices/1/edit')).text()
  expect(edit).toMatch(/<input[^>]*name="pdf"[^>]*type="file"/)
  expect(edit).not.toMatch(/<input[^>]*name="pdf"[^>]*required/)
})

test('a file of the wrong kind shows its error in the form', async () => {
  const image = new File([png], 'june.pdf', { type: 'application/pdf' })

  const response = await request.post('/invoices', { number: '7', pdf: image })

  await assertInvalid(response, 'pdf')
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
  expect(left).toMatch(/^objects\/[0-9a-f]{64}\/files\//)
  expect(rest).toEqual([])

  const kept = await request.get('/galleries/south/photos/1')
  expect(kept.status).toBe(200)
  await kept.body?.cancel()
  await other.destroy()
  expect(await keys()).toEqual([])
})
