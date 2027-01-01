import { Model, string } from '@pistonjs/database'
import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  connectFileModels,
  file,
  removeUnusedFiles,
} from '../src/fields/index.js'
import { bucket } from '../src/index.js'
import { Invoice, invoiceTable, pdf } from './file-fixture.js'

class SharedInvoice extends Model.fields({
  number: string().required(),
  pdf: file().public().required(),
}) {
  static override readonly tableName = 'invoices'
}

const { DB: d1 } = env as { DB: D1Database }
const storage = bucket()
const day = 86_400_000

beforeEach(async () => {
  await d1.batch(
    ['DROP TABLE IF EXISTS invoices', invoiceTable].map((query) =>
      d1.prepare(query),
    ),
  )

  const { objects } = await storage.list()

  if (objects.length > 0) await storage.delete(objects.map(({ key }) => key))
})

afterEach(() => {
  vi.restoreAllMocks()
  connectFileModels({})
})

async function orphan(prefix: string): Promise<string> {
  const key = `${prefix}${crypto.randomUUID()}`
  await storage.put(key, 'orphan')

  return key
}

function listWithAges(ages: ReadonlyMap<string, number>, limit: number) {
  const list = storage.list.bind(storage)
  const now = Date.now()
  vi.spyOn(Date, 'now').mockReturnValue(now)

  return vi.spyOn(storage, 'list').mockImplementation(async (options) => {
    const page = await list({ ...options, limit })

    for (const object of page.objects) {
      const age = ages.get(object.key)

      if (age !== undefined) {
        Object.defineProperty(object, 'uploaded', {
          value: new Date(now - age),
        })
      }
    }

    return page
  })
}

it('scans both visibilities and all pages, preserving shared-table rows and young files', async () => {
  const privateInvoice = await Invoice.create({ number: '1', pdf: pdf() })
  const publicInvoice = await SharedInvoice.create({ number: '2', pdf: pdf() })
  const privateOrphan = await orphan('files/invoices/pdf/')
  const secondOrphan = await orphan('files/invoices/pdf/')
  const publicOrphan = await orphan('public/invoices/pdf/')
  const otherColumn = await orphan('files/invoices/other/')
  const almostOld = await orphan('public/invoices/pdf/')
  const atCutoff = await orphan('files/invoices/pdf/')
  const keptPrivate = privateInvoice.pdf.key ?? ''
  const keptPublic = publicInvoice.pdf.key ?? ''

  const ages = new Map([
    [privateOrphan, 3 * day],
    [secondOrphan, 3 * day],
    [publicOrphan, 3 * day],
    [otherColumn, 3 * day],
    [keptPrivate, 3 * day],
    [keptPublic, 3 * day],
    [almostOld, 2 * day - 1],
    [atCutoff, 2 * day],
  ])

  const list = listWithAges(ages, 1)

  expect(await removeUnusedFiles(Invoice, { olderThan: '2 days' })).toBe(3)

  expect(
    list.mock.calls.some(([options]) => options?.cursor !== undefined),
  ).toBe(true)

  for (const key of [privateOrphan, secondOrphan, publicOrphan]) {
    expect(await storage.head(key)).toBeNull()
  }

  for (const key of [
    otherColumn,
    keptPrivate,
    keptPublic,
    almostOld,
    atCutoff,
  ]) {
    expect(await storage.head(key)).not.toBeNull()
  }

  expect(await (await Invoice.find(publicInvoice.id)).pdf.text()).toBe(
    await pdf().text(),
  )
})

it('keeps an upload that has reached R2 while a concurrent save is still waiting to write its row', async () => {
  const abandoned = await orphan('files/invoices/pdf/')
  const list = listWithAges(new Map([[abandoned, 2 * day]]), 1)
  const put = storage.put.bind(storage)
  const uploaded = Promise.withResolvers<string>()
  const allowSave = Promise.withResolvers<void>()

  vi.spyOn(storage, 'put').mockImplementationOnce(
    async (key, body, options) => {
      const stored = await put(key, body, options)
      uploaded.resolve(key)
      await allowSave.promise

      return stored
    },
  )

  const saving = Invoice.create({ number: '1', pdf: pdf() })

  try {
    const staging = await uploaded.promise
    expect(await Invoice.count()).toBe(0)
    expect(await removeUnusedFiles(Invoice)).toBe(1)
    expect(list).toHaveBeenCalled()
    expect(await storage.head(staging)).not.toBeNull()
  } finally {
    allowSave.resolve()
    await saving
  }

  const invoice = await saving

  expect(await (await Invoice.find(invoice.id)).pdf.text()).toBe(
    await pdf().text(),
  )
})

it('removes nothing of a page when its query fails', async () => {
  const first = await orphan('files/invoices/pdf/')
  const second = await orphan('public/invoices/pdf/')

  listWithAges(
    new Map([
      [first, 2 * day],
      [second, 2 * day],
    ]),
    1,
  )

  const prepare = d1.prepare.bind(d1)
  let scans = 0

  vi.spyOn(d1, 'prepare').mockImplementation((query) => {
    if (query.includes('json_each') && ++scans === 4) {
      return prepare('select value from missing_table where value = ?')
    }

    return prepare(query)
  })

  await expect(removeUnusedFiles(Invoice)).rejects.toThrow('missing_table')
  expect(await storage.head(first)).toBeNull()
  expect(await storage.head(second)).not.toBeNull()
})

it.each([
  ['23 hours', RangeError, 'at least 1 day'],
  ['1000000000000 days', RangeError, 'within a safe duration'],
] as const)(
  'rejects %s before listing any objects',
  async (olderThan, error, message) => {
    const list = vi.spyOn(storage, 'list')

    const cleaning = removeUnusedFiles(Invoice, { olderThan })
    await expect(cleaning).rejects.toThrow(error)
    await expect(cleaning).rejects.toThrow(message)

    expect(list).not.toHaveBeenCalled()
  },
)

it('rejects an invalid duration from JavaScript and skips a model without file fields', async () => {
  class Plain extends Model.fields({ title: string() }) {}

  const list = vi.spyOn(storage, 'list')
  const prepare = vi.spyOn(d1, 'prepare')
  // @ts-expect-error JavaScript callers can supply strings outside the duration type.
  const cleaning = removeUnusedFiles(Invoice, { olderThan: 'yesterday' })
  await expect(cleaning).rejects.toThrow(TypeError)
  expect(await removeUnusedFiles(Plain)).toBe(0)
  expect(list).not.toHaveBeenCalled()
  expect(prepare).not.toHaveBeenCalled()
})

it('keeps a file after its column is renamed and the old name is reused', async () => {
  class RenamedInvoice extends Model.fields({ pdf: file(), coverPdf: file() }) {
    static override readonly tableName = 'invoices'
  }

  const invoice = await Invoice.create({ number: '1', pdf: pdf() })
  const key = invoice.pdf.key ?? ''
  const unused = await orphan('files/invoices/pdf/')

  await d1.batch([
    d1.prepare('ALTER TABLE invoices RENAME COLUMN pdf TO cover_pdf'),
    d1.prepare('ALTER TABLE invoices ADD COLUMN pdf TEXT'),
  ])

  listWithAges(
    new Map([
      [key, 2 * day],
      [unused, 2 * day],
    ]),
    100,
  )

  expect(await removeUnusedFiles(RenamedInvoice)).toBe(1)
  expect(await storage.head(key)).not.toBeNull()
  expect(await storage.head(unused)).toBeNull()
})

it('keeps both files after their columns swap values', async () => {
  const invoice = await Invoice.create({
    number: '1',
    pdf: pdf(),
    receipt: pdf('receipt'),
  })

  const pdfKey = invoice.pdf.key ?? ''
  const receiptKey = invoice.receipt?.key ?? ''

  await d1.prepare('UPDATE invoices SET pdf = receipt, receipt = pdf').run()

  listWithAges(
    new Map([
      [pdfKey, 2 * day],
      [receiptKey, 2 * day],
    ]),
    100,
  )

  expect(await removeUnusedFiles(Invoice)).toBe(0)
  expect(await storage.head(pdfKey)).not.toBeNull()
  expect(await storage.head(receiptKey)).not.toBeNull()
})

it('skips a model whose table does not exist yet and asks a shared column once', async () => {
  class Contract extends Model.fields({ pdf: file() }) {}

  connectFileModels({ Invoice, SharedInvoice, Contract })
  const unused = await orphan('files/invoices/pdf/')
  listWithAges(new Map([[unused, 2 * day]]), 100)
  const prepare = vi.spyOn(d1, 'prepare')

  expect(await removeUnusedFiles(Invoice)).toBe(1)
  expect(await storage.head(unused)).toBeNull()

  expect(
    prepare.mock.calls.filter(([query]) => query.includes('json_each')),
  ).toHaveLength(2)
})

it('reads 2000 model rows per candidate page without a file-key index', async () => {
  await d1
    .prepare(
      `
    with recursive counter(n) as (
      values (1)
      union all
      select n + 1 from counter where n < 2000
    )
    insert into invoices (number, pdf, created_at, updated_at)
    select n, json_object('key', 'files/invoices/pdf/stored-' || n), 0, 0 from counter
  `,
    )
    .run()

  const first = await orphan('files/invoices/pdf/')
  const second = await orphan('files/invoices/pdf/')

  listWithAges(
    new Map([
      [first, 2 * day],
      [second, 2 * day],
    ]),
    1,
  )

  const prepare = vi.spyOn(d1, 'prepare')

  expect(await removeUnusedFiles(Invoice)).toBe(2)

  const queries = prepare.mock.calls
    .map(([sql]) => sql)
    .filter(
      (sql) => sql.includes('json_each') && sql.includes('"invoices"."pdf"'),
    )

  const [query] = queries

  if (query === undefined) throw new Error('Cleanup did not query the model.')

  expect(queries).toEqual([query, query])

  for (const key of [first, second]) {
    const { meta } = await d1
      .prepare(query)
      .bind(JSON.stringify([key]))
      .all()

    expect(meta.rows_read).toBe(2001)
  }

  const { meta } = await d1
    .prepare(query)
    .bind(JSON.stringify([first, second]))
    .all()

  expect(meta.rows_read).toBe(2002)
})

it('a public field without a route omits the link in JSON and names the missing route in url()', async () => {
  const invoice = await SharedInvoice.create({ number: '1', pdf: pdf() })

  expect(invoice.pdf.toJSON()).not.toHaveProperty('url')
  expect(invoice.toJSON().pdf).not.toHaveProperty('url')
  expect(() => invoice.pdf.url()).toThrow('r.use(publicFiles())')
})
