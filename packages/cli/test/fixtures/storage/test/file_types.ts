import { type Params } from '@pistonjs/core'
import {
  type FileDetails,
  type FileField,
  type PublicFileDetails,
  file,
} from '@pistonjs/storage/fields'
import { expectTypeOf } from 'vitest'

export const requiredFile = file().required()

expectTypeOf(requiredFile).toExtend<FileField<typeof requiredFile._, false>>()

async function permittedFiles(params: Params, invoice: Invoice): Promise<void> {
  const added = await params.permit(Invoice, 'pdf', 'note')
  const changed = await params.permit(invoice, 'pdf', 'note')
  expectTypeOf(added.pdf).toEqualTypeOf<File>()
  expectTypeOf(added.note).toEqualTypeOf<File | null | undefined>()
  expectTypeOf(changed.pdf).toEqualTypeOf<File | undefined>()
  expectTypeOf(changed.note).toEqualTypeOf<File | null | undefined>()
}

void permittedFiles

async function publicAndPrivateFiles(invoice: Invoice): Promise<void> {
  expectTypeOf(removeUnusedFiles(Invoice)).toEqualTypeOf<Promise<number>>()
  expectTypeOf(invoice.note).toEqualTypeOf<PublicStoredFile | null>()
  expectTypeOf(invoice.toJSON().pdf).toEqualTypeOf<FileDetails>()
  expectTypeOf(invoice.toJSON().note).toEqualTypeOf<PublicFileDetails | null>()
  const gallery = await Gallery.create({ name: 'types' })
  const photo = await gallery.photo(1)
  expectTypeOf(photo.image).toEqualTypeOf<FileDetails>()
  expectTypeOf(photo.previewImage).toEqualTypeOf<PublicFileDetails | null>()
  // @ts-expect-error Private RPC file details have no URL.
  void photo.image.url
  // @ts-expect-error Private fields expose no URL.
  invoice.pdf.url()
}

void publicAndPrivateFiles
