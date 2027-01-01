import { expect, test } from 'vitest'

class PrivateInvoice extends ApplicationModel.fields({
  number: string().required(),
  pdf: file().required(),
  note: file(),
}) {
  static override readonly tableName = 'invoices'
}

test('saving the same file after making its field public gives it a new key and URL', async () => {
  const original = sampleFile('application/pdf')

  const privateInvoice = await PrivateInvoice.create({
    number: '7',
    pdf: sampleFile('application/pdf'),
    note: original,
  })

  const key = privateInvoice.note?.key ?? ''
  const invoice = await Invoice.find(privateInvoice.id)

  expect(invoice.note?.toJSON()).not.toHaveProperty('url')
  expect(() => invoice.note?.url()).toThrow('Save the file again')
  await invoice.update({ note: invoice.note })
  expect(invoice.note?.key).toMatch(/^public\/invoices\/note\//)
  expect(invoice.note?.url()).toMatch(/^\/media\/invoices\/note\//)

  expect(await invoice.note?.arrayBuffer()).toEqual(
    await original.arrayBuffer(),
  )

  expect(await bucket().head(key)).toBeNull()

  const pending = new Invoice({
    number: '8',
    pdf: sampleFile('application/pdf'),
    note: sampleFile(),
  })

  expect(pending.note?.toJSON()).not.toHaveProperty('url')
  expect(() => pending.note?.url()).toThrow('Save the file again')
})

test('a public link survives making its field private until the file is replaced', async () => {
  const invoice = await Invoice.create({
    number: '7',
    pdf: sampleFile('application/pdf'),
    note: sampleFile(),
  })

  const oldURL = invoice.note?.url() ?? ''
  const oldKey = invoice.note?.key ?? ''
  const sameRow = await PrivateInvoice.find(invoice.id)
  expect(sameRow.note).not.toHaveProperty('url')
  await sameRow.update({ number: '8' })
  expect(sameRow.note?.key).toBe(oldKey)

  const original = await request.get(oldURL)
  expect(original.status).toBe(200)
  await original.body?.cancel()

  await sameRow.update({ note: sameRow.note })
  expect(sameRow.note?.key).toMatch(/^files\/invoices\/note\//)
  expect(sameRow.note?.key).not.toBe(oldKey)
  expect(await sameRow.note?.text()).toBe(await sampleFile().text())

  expect((await request.get(oldURL)).status).toBe(404)
})

test('copying a private file to a public field leaves the source in place', async () => {
  const upload = sampleFile('application/pdf')
  const invoice = await Invoice.create({ number: '7', pdf: upload })
  const sourceKey = invoice.pdf.key ?? ''

  await invoice.update({ note: invoice.pdf })

  expect(invoice.pdf.key).toBe(sourceKey)
  expect(invoice.note?.key).toMatch(/^public\/invoices\/note\//)
  expect(await invoice.pdf.arrayBuffer()).toEqual(await upload.arrayBuffer())
  const reply = await request.get(invoice.note?.url() ?? '')
  expect(reply.status).toBe(200)
  expect(await reply.arrayBuffer()).toEqual(await upload.arrayBuffer())
})
