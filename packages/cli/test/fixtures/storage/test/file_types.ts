import { type Params } from '@pistonjs/core'
import { type FileField, file } from '@pistonjs/storage/fields'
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
