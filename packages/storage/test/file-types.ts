import { Model, type Updates, string } from '@pistonjs/database'
import { expectTypeOf } from 'vitest'
import { file as zodFile } from 'zod'
import { type Params } from '../../core/src/index.js'
import { type StoredFile, file } from '../src/fields/index.js'

export const requiredFile = file().required()

class Invoice extends Model.fields({
  number: string().required(),
  pdf: file().mime(['application/pdf']).max('10mb').required(),
  receipt: file().hidden(),
}) {}

expectTypeOf<ConstructorParameters<typeof Invoice>[0]>().toEqualTypeOf<{
  number: string
  pdf: File | StoredFile
  receipt?: File | StoredFile | null | undefined
}>()

expectTypeOf<Updates<Invoice>>().toEqualTypeOf<{
  number?: string
  pdf?: File | StoredFile
  receipt?: File | StoredFile | null | undefined
}>()

expectTypeOf<Invoice['pdf']>().toEqualTypeOf<StoredFile>()
expectTypeOf<Invoice['receipt']>().toEqualTypeOf<StoredFile | null>()

expectTypeOf<
  (typeof Invoice.table.$inferSelect)['pdf']
>().toEqualTypeOf<StoredFile>()

const upload = new File(['contents'], 'invoice.pdf', {
  type: 'application/pdf',
})

const invoice = new Invoice({ number: '1', pdf: upload })

async function permittedFiles(params: Params): Promise<void> {
  const added = await params.permit(Invoice, 'pdf', 'receipt')
  const changed = await params.permit(invoice, 'pdf', 'receipt')
  expectTypeOf(added.pdf).toEqualTypeOf<File>()
  expectTypeOf(added.receipt).toEqualTypeOf<File | null | undefined>()
  expectTypeOf(changed.pdf).toEqualTypeOf<File | undefined>()
  expectTypeOf(changed.receipt).toEqualTypeOf<File | null | undefined>()
}

void permittedFiles

expectTypeOf(
  Invoice.create({ number: '2', pdf: invoice.pdf, receipt: upload }),
).toEqualTypeOf<Promise<Invoice>>()

expectTypeOf(invoice.update({ pdf: upload, receipt: null })).toEqualTypeOf<
  Promise<void>
>()

expectTypeOf(invoice.toJSON()).toEqualTypeOf<{
  id: number
  number: string
  pdf: StoredFile
  createdAt: Date
  updatedAt: Date
}>()

// @ts-expect-error A raw object cannot stand for a file.
void invoice.update({ pdf: { key: 'files/other' } })
// @ts-expect-error A required file cannot be null.
void invoice.update({ pdf: null })
// @ts-expect-error A required file cannot be omitted.
void Invoice.create({ number: '1' })
// @ts-expect-error File limits are bytes, kb or mb.
file().max('10gb')
// @ts-expect-error A file field has no minimum.
file().min(12)
// @ts-expect-error A file field has no uniqueness rule.
file().unique()
// @ts-expect-error A file field has no default.
file().default(invoice.pdf)
// @ts-expect-error A file field has no generic check rule.
file().check(zodFile())
