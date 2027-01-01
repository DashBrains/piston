import { Model, belongsTo, hasMany, string } from '@pistonjs/database'
import { file } from '../src/fields/index.js'

type FileField = ReturnType<typeof file>
type Text = ReturnType<typeof string>
type RequiredText = ReturnType<Text['required']>

const InvoiceModel: ReturnType<
  typeof Model.fields<
    typeof Model,
    {
      number: ReturnType<RequiredText['unique']>
      pdf: ReturnType<FileField['required']>
      receipt: ReturnType<FileField['hidden']>
    }
  >
> = Model.fields({
  number: string().required().unique(),
  pdf: file().mime(['application/pdf']).max('1kb').required(),
  receipt: file().hidden(),
})

export class Invoice extends InvoiceModel {
  attachments: ReturnType<typeof hasMany<Attachment>> = hasMany(
    () => Attachment,
    { onDelete: 'delete' },
  )
}

type InvoiceParent = ReturnType<
  ReturnType<typeof belongsTo<Invoice>>['required']
>

const AttachmentModel: ReturnType<
  typeof Model.fields<
    typeof Model,
    { invoice: InvoiceParent; file: ReturnType<FileField['required']> }
  >
> = Model.fields({
  invoice: belongsTo(() => Invoice).required(),
  file: file().required(),
})

export class Attachment extends AttachmentModel {}

export const invoiceTable = `CREATE TABLE invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT NOT NULL UNIQUE,
  pdf TEXT NOT NULL, receipt TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
)`

export const attachmentTable = `CREATE TABLE attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  file TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
)`

export function pdf(
  content = 'original',
  name = 'invoice.pdf',
  type = 'application/pdf',
): File {
  return new File([`%PDF-1.7\n${content}`], name, { type })
}
