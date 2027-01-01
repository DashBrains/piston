import { env } from 'cloudflare:workers'
import { expect, test } from 'vitest'

test('a previously private or pending file omits its URL until it is saved as public', async () => {
  const invoice = await Invoice.create({
    number: '7',
    pdf: sampleFile('application/pdf'),
  })

  const original = sampleFile('application/pdf')
  const key = `files/invoices/note/${crypto.randomUUID()}`
  await bucket().put(key, original)

  await env.DB.prepare('UPDATE invoices SET note = ?')
    .bind(
      JSON.stringify({
        key,
        name: original.name,
        type: original.type,
        size: original.size,
      }),
    )
    .run()

  await invoice.reload()

  expect(invoice.note?.toJSON()).not.toHaveProperty('url')
  expect(() => invoice.note?.url()).toThrow('Save the file again')
  await invoice.update({ note: sampleFile('application/pdf') })
  expect(invoice.note?.url()).toMatch(/^\/media\/invoices\/note\//)

  const pending = new Invoice({
    number: '8',
    pdf: sampleFile('application/pdf'),
    note: sampleFile(),
  })

  expect(pending.note?.toJSON()).not.toHaveProperty('url')
  expect(() => pending.note?.url()).toThrow('Save the file again')
})

class PrivateInvoice extends ApplicationModel.fields({
  number: string().required(),
  pdf: file().required(),
  note: file(),
}) {
  static override readonly tableName = 'invoices'
}

test('a public link survives making its field private until the file is replaced', async () => {
  const invoice = await Invoice.create({
    number: '7',
    pdf: sampleFile('application/pdf'),
    note: sampleFile(),
  })

  const oldURL = invoice.note?.url() ?? ''
  const sameRow = await PrivateInvoice.find(invoice.id)
  expect(sameRow.note).not.toHaveProperty('url')

  const original = await request.get(oldURL)
  expect(original.status).toBe(200)
  await original.body?.cancel()

  await sameRow.update({ note: sameRow.pdf })
  expect(sameRow.note?.key).toMatch(/^files\/invoices\/note\//)
  expect(sameRow.note?.key).not.toBe(sameRow.pdf.key)

  expect(await sameRow.note?.arrayBuffer()).toEqual(
    await sameRow.pdf.arrayBuffer(),
  )

  expect((await request.get(oldURL)).status).toBe(404)
})
