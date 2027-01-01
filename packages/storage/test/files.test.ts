import { RecordInvalid, RecordNotFound } from '@pistonjs/database'
import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { StoredFile, StoredFileNotFound } from '../src/fields/index.js'
import { bucket } from '../src/index.js'
import {
  Attachment,
  Invoice,
  attachmentTable,
  invoiceTable,
  pdf,
} from './file-fixture.js'

const { DB: d1, BUCKET: r2 } = env as { DB: D1Database; BUCKET: R2Bucket }

beforeEach(async () => {
  await d1.batch(
    [
      'DROP TABLE IF EXISTS attachments',
      'DROP TABLE IF EXISTS invoices',
      invoiceTable,
      attachmentTable,
    ].map((query) => d1.prepare(query)),
  )

  const existing = await keys()

  if (existing.length > 0) await r2.delete(existing)
})

afterEach(() => vi.restoreAllMocks())

async function keys(): Promise<string[]> {
  const { objects } = await bucket().list({ prefix: 'files/' })

  return objects.map(({ key }) => key)
}

it('has a pending immutable value until saving, then reads the file from R2', async () => {
  const original = pdf(
    'example',
    'dir\\example.pdf',
    'application/octet-stream',
  )

  const invoice = new Invoice({ number: '1', pdf: original, receipt: original })

  expect(invoice.pdf).toBeInstanceOf(StoredFile)
  expect(invoice.pdf.key).toBeUndefined()
  expect(invoice.pdf.checksum).toBeUndefined()
  expect(await invoice.pdf.text()).toBe(await original.text())
  expect(await invoice.pdf.arrayBuffer()).toEqual(await original.arrayBuffer())

  expect(await new Response(await invoice.pdf.stream()).text()).toBe(
    await original.text(),
  )

  await invoice.save()
  const { key, checksum } = invoice.pdf
  expect(key).toMatch(/^files\/invoices\/pdf\/[\da-f-]{36}$/)
  expect(checksum).toMatch(/^[\da-f]{32}$/)
  expect(invoice.receipt?.key).not.toBe(key)
  const object = await r2.head(key ?? '')
  expect(checksum).toBe(object?.checksums.toJSON().md5 ?? object?.etag)
  expect(object?.httpMetadata?.contentType).toBe('application/pdf')

  const get = vi.spyOn(r2, 'get')
  const again = await Invoice.find(invoice.id)
  expect(again.pdf).toBeInstanceOf(StoredFile)
  expect(again.pdf.key).toBe(key)
  expect(get).not.toHaveBeenCalled()
  expect(await again.pdf.text()).toBe(await original.text())
  expect(await again.pdf.arrayBuffer()).toEqual(await original.arrayBuffer())

  expect(await new Response(await again.pdf.stream()).text()).toBe(
    await original.text(),
  )

  expect(again.pdf.toJSON()).toEqual({
    name: 'example.pdf',
    type: 'application/pdf',
    size: original.size,
  })

  expect(JSON.parse(JSON.stringify(invoice))).not.toHaveProperty('receipt')
  expect(Reflect.set(again.pdf, 'name', 'new.pdf')).toBe(false)

  const row = await d1
    .prepare('SELECT pdf FROM invoices WHERE id = ?')
    .bind(invoice.id)
    .first<string>('pdf')

  expect(JSON.parse(row ?? '')).toEqual({
    key,
    checksum,
    ...again.pdf.toJSON(),
  })

  await r2.delete(key ?? '')
  await expect(again.pdf.text()).rejects.toBeInstanceOf(StoredFileNotFound)

  await expect(again.pdf.arrayBuffer()).rejects.toBeInstanceOf(
    StoredFileNotFound,
  )

  await expect(again.pdf.stream()).rejects.toBeInstanceOf(StoredFileNotFound)
})

it('validates the entire record before putting any file', async () => {
  const put = vi.spyOn(r2, 'put')
  const file = new File(['wrong'], 'fake.pdf', { type: 'application/pdf' })
  const invoice = new Invoice({ number: '', pdf: pdf(), receipt: file })

  await expect(invoice.save()).rejects.toMatchObject({
    errors: { number: ['Required'], receipt: ['Is not a valid PDF file'] },
  })

  expect(put).not.toHaveBeenCalled()
})

it('does not copy an unchanged key but copies a file from another row or field', async () => {
  const original = await Invoice.create({ number: '1', pdf: pdf() })
  const key = original.pdf.key
  const copy = await Invoice.create({ number: '2', pdf: original.pdf })

  await original.update({
    pdf: (await Invoice.find(original.id)).pdf,
    receipt: original.pdf,
  })

  expect(original.pdf.key).toBe(key)
  expect(new Set(await keys()).size).toBe(3)
  expect(copy.pdf.key).not.toBe(key)
  expect(original.receipt?.key).not.toBe(key)
  expect(await copy.pdf.text()).toBe(await original.pdf.text())
  expect(await original.receipt?.text()).toBe(await original.pdf.text())

  await original.destroy()
  expect(await copy.pdf.text()).toBe(await pdf().text())
  expect(await keys()).toEqual([copy.pdf.key])
})

it('retires files on replace and removal and exposes a pending update immediately', async () => {
  const invoice = await Invoice.create({
    number: '1',
    pdf: pdf(),
    receipt: pdf(),
  })

  const original = await keys()
  const next = pdf('new')
  const update = invoice.update({ pdf: next, receipt: null })

  expect(invoice.pdf.key).toBeUndefined()
  expect(await invoice.pdf.text()).toBe(await next.text())
  await update

  expect(invoice.receipt).toBeNull()
  expect(original).not.toContain(invoice.pdf.key)
  expect(await keys()).toEqual([invoice.pdf.key])
})

it('serializes replacements and reloads on the same instance', async () => {
  const invoice = await Invoice.create({ number: '1', pdf: pdf() })
  const first = invoice.update({ pdf: pdf('first') })
  const second = invoice.update({ pdf: pdf('second') })
  const reload = invoice.reload()

  await Promise.all([first, second, reload])

  expect(await invoice.pdf.text()).toBe(await pdf('second').text())
  expect(await keys()).toEqual([invoice.pdf.key])
})

it('retires the file actually replaced by concurrent updates from separate instances', async () => {
  const invoice = await Invoice.create({ number: '1', pdf: pdf() })
  const other = await Invoice.find(invoice.id)

  await Promise.all([
    invoice.update({ pdf: pdf('first') }),
    other.update({ pdf: pdf('second') }),
  ])

  const saved = await Invoice.find(invoice.id)
  expect(await keys()).toEqual([saved.pdf.key])
  expect(await saved.pdf.text()).toMatch(/first|second/)
})

it('removes staged files when a constraint definitely rejected the record', async () => {
  const saved = await Invoice.create({ number: '1', pdf: pdf() })
  const put = vi.spyOn(r2, 'put')

  await expect(
    Invoice.create({ number: '1', pdf: pdf('duplicate') }),
  ).rejects.toBeInstanceOf(RecordInvalid)

  expect(put).toHaveBeenCalledOnce()
  expect(await keys()).toEqual([saved.pdf.key])
})

it('removes staged files when a replacement no longer has a row', async () => {
  const invoice = await Invoice.create({ number: '1', pdf: pdf() })
  await (await Invoice.find(invoice.id)).destroy()

  await expect(invoice.update({ pdf: pdf('new') })).rejects.toBeInstanceOf(
    RecordNotFound,
  )

  expect(await keys()).toEqual([])
})

it('preserves both keys when the database commits but its response is lost', async () => {
  const invoice = await Invoice.create({ number: '1', pdf: pdf() })
  const oldKey = invoice.pdf.key
  const batch = d1.batch.bind(d1)

  vi.spyOn(d1, 'batch').mockImplementationOnce(async (queries) => {
    await batch(queries)
    throw new Error('Network lost the write result')
  })

  await expect(invoice.update({ pdf: pdf('committed') })).rejects.toThrow(
    'Network lost the write result',
  )

  const written = await Invoice.find(invoice.id)
  expect(await written.pdf.text()).toBe(await pdf('committed').text())

  expect(await keys()).toEqual(
    expect.arrayContaining([oldKey, written.pdf.key]),
  )
})

it('removes the first staged file when putting the second file fails', async () => {
  const put = r2.put.bind(r2)

  vi.spyOn(r2, 'put')
    .mockImplementationOnce(put)
    .mockRejectedValueOnce(new Error('Second put failed'))

  await expect(
    Invoice.create({ number: '1', pdf: pdf(), receipt: pdf() }),
  ).rejects.toThrow('Second put failed')

  expect(await Invoice.count()).toBe(0)
  expect(await keys()).toEqual([])
})

it('awaits a failed deletion, reports it and keeps the saved row', async () => {
  const invoice = await Invoice.create({ number: '1', pdf: pdf() })
  const key = invoice.pdf.key
  const deleteStarted = Promise.withResolvers<void>()
  const finishDelete = Promise.withResolvers<void>()

  const del = vi.spyOn(r2, 'delete').mockImplementationOnce(async () => {
    deleteStarted.resolve()
    await finishDelete.promise
    throw new Error('R2 could not delete')
  })

  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const updated = vi.fn()
  const replacement = invoice.update({ pdf: pdf('kept') }).then(updated)

  await deleteStarted.promise
  expect(updated).not.toHaveBeenCalled()
  finishDelete.resolve()
  await replacement

  expect(del).toHaveBeenCalledWith([key])
  expect(log).toHaveBeenCalledOnce()

  expect(await (await Invoice.find(invoice.id)).pdf.text()).toBe(
    await pdf('kept').text(),
  )
})

it('uses the deleted rows to clean up children and a parent loaded before its file changed', async () => {
  const invoice = await Invoice.create({ number: '1', pdf: pdf() })

  const child = await Attachment.create({
    invoiceId: invoice.id,
    file: pdf('child'),
  })

  const current = await Invoice.find(invoice.id)
  await current.update({ pdf: child.file })

  await invoice.destroy()

  expect(await Invoice.count()).toBe(0)
  expect(await Attachment.count()).toBe(0)
  expect(await keys()).toEqual([])
})

it('keeps files when SQL deletes a row directly', async () => {
  const invoice = await Invoice.create({ number: '1', pdf: pdf() })
  await d1.prepare('DELETE FROM invoices').run()

  expect(await Invoice.count()).toBe(0)
  expect(await keys()).toEqual([invoice.pdf.key])
})
