import { env } from 'cloudflare:workers'
import { expect, test, vi } from 'vitest'

test('generated class loading keeps files after a table is renamed and its old name is reused', async () => {
  const invoice = await Invoice.create({
    number: '1',
    pdf: sampleFile('application/pdf'),
  })

  const key = invoice.pdf.key ?? ''
  const unused = `files/invoices/pdf/${crypto.randomUUID()}`
  await bucket().put(unused, 'orphan')

  await env.DB.batch([
    env.DB.prepare('ALTER TABLE invoices RENAME TO archived_invoices'),
    env.DB.prepare(
      'CREATE TABLE invoices AS SELECT * FROM archived_invoices WHERE 0',
    ),
  ])

  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 86_400_000)

  try {
    expect(await removeUnusedFiles(Invoice)).toBe(1)
    expect(await bucket().head(unused)).toBeNull()
    expect((await ArchivedInvoice.find(invoice.id)).pdf.key).toBe(key)
    expect(await bucket().head(key)).not.toBeNull()
  } finally {
    now.mockRestore()
  }
})
