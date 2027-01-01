import { expect, test } from 'vitest'
import * as z from 'zod'

const document = z
  .file()
  .superRefine(async (file, context) => {
    if (file instanceof File && (await file.text()) === 'invalid') {
      context.addIssue({ code: 'custom', message: 'The document is invalid' })
    }
  })
  .pipe(z.file().mime(['application/pdf', 'text/plain']))

const upload = z.object({ document })
const changes = upload.partial()

// The model side of the input protocol, independent of the storage package.
class Upload {
  readonly id = 1
  document = new File(['saved'], 'saved.pdf')

  constructor(values?: { document: File }) {
    if (values !== undefined) this.document = values.document
  }

  static '~input'() {
    return upload
  }

  static '~hidden'() {
    return []
  }

  '~input'() {
    return changes
  }

  update(values: { document?: File }) {
    Object.assign(this, values)

    return Promise.resolve()
  }
}

class ImportForm extends ApplicationForm.fields({ document: z.file() }) {}

function UploadFields({ form }: { form: Form<Upload> }) {
  return (
    <form method="post" encType="multipart/form-data">
      <label {...form.label('document')}>Document</label>
      <input {...form.input('document')} />
      <p {...form.error('document')} />
    </form>
  )
}

class UploadsController extends Controller {
  new() {
    return this.render(UploadFields, { form: this.form(Upload) })
  }

  edit() {
    return this.render(UploadFields, { form: this.form(new Upload()) })
  }

  async create() {
    const { document } = await this.params.permit<
      { document: File },
      'document'
    >(Upload, 'document')

    return { name: document.name }
  }

  async update() {
    const record = new Upload()
    await record.update(await this.params.permit(record, 'document'))

    return { name: record.document.name }
  }

  async import() {
    const { document } = await this.params.parse(ImportForm)

    if (!(document instanceof File)) throw new TypeError('Expected a File')

    return { name: document.name, size: document.size }
  }
}

const app = routes((r) => {
  r.resources(UploadsController)
  r.post('/import', UploadsController, 'import')
})

function submit(path: string, file: File, method = 'POST') {
  const body = new FormData()
  body.set('document', file)

  return app.request(path, { method, body, headers: { accept: 'text/html' } })
}

test('a new model has a required file input with its MIME types and no value', async () => {
  const page = await (await app.request('/uploads/new')).text()

  expect(page).toContain('encType="multipart/form-data"')

  expect(page).toContain(
    '<input id="upload_document" name="document" required="" type="file" accept="application/pdf,text/plain"/>',
  )
})

test('an edit input has no value and leaving it blank keeps the saved file', async () => {
  const page = await (await app.request('/uploads/1/edit')).text()

  expect(page).toContain(
    '<input id="upload_document" name="document" type="file" accept="application/pdf,text/plain"/>',
  )

  const response = await submit('/uploads/1?_method=PATCH', new File([], ''))

  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ name: 'saved.pdf' })
})

test('the new form shows missing files and async errors beside the input', async () => {
  for (const [file, message] of [
    [new File([], ''), 'Required'],
    [
      new File(['invalid'], 'invalid.txt', { type: 'text/plain' }),
      'The document is invalid',
    ],
  ] as const) {
    const response = await submit('/uploads', file)
    const page = await response.text()

    expect(response.status).toBe(422)

    expect(page).toContain(
      'aria-invalid="true" aria-describedby="upload_document_error" type="file"',
    )

    expect(page).toContain(`<p id="upload_document_error">${message}</p>`)
    expect(page).not.toContain('value=')
  }
})

test('ApplicationForm accepts a chosen zero-byte file and requires a selection', async () => {
  const empty = await submit('/import', new File([], 'empty.txt'))
  expect(await empty.json()).toEqual({ name: 'empty.txt', size: 0 })

  const absent = await submit('/import', new File([], ''))
  expect(absent.status).toBe(422)
})
