import { Model, type Updates, belongsTo, string } from '@pistonjs/database'
import { expectTypeOf } from 'vitest'
import { file as zodFile } from 'zod'
import { type Params } from '../../core/src/index.js'
import {
  type FileDetails,
  type PublicFileDetails,
  type PublicStoredFile,
  type StoredFile,
  file,
} from '../src/fields/index.js'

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
  pdf: FileDetails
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

class Article extends Model.fields({
  coverImage: file().public().mime(['image/png']).max('1mb').required(),
  privateImage: file(),
  hiddenImage: file().public().hidden(),
}) {}

class Comment extends Model.fields({
  article: belongsTo(() => Article).required(),
}) {}

async function publicAndPrivateTypes(): Promise<void> {
  const comment = await Comment.include('article').find(1)
  expectTypeOf(comment.article.coverImage).toEqualTypeOf<PublicStoredFile>()
  expectTypeOf(comment.article.coverImage.url()).toEqualTypeOf<string>()

  expectTypeOf(
    comment.article.toJSON().coverImage,
  ).toEqualTypeOf<PublicFileDetails>()

  expectTypeOf(comment.article.toJSON().coverImage.url).toEqualTypeOf<
    string | undefined
  >()

  expectTypeOf(comment.toJSON().article.toJSON().coverImage.url).toEqualTypeOf<
    string | undefined
  >()

  expectTypeOf(comment.article.privateImage).toEqualTypeOf<StoredFile | null>()
  // @ts-expect-error Private records have no public URL.
  comment.article.privateImage?.url()
  // @ts-expect-error Private JSON has no public URL.
  void comment.article.toJSON().privateImage?.url
  // @ts-expect-error The hidden public field is omitted from JSON.
  void comment.article.toJSON().hiddenImage
}

void publicAndPrivateTypes
