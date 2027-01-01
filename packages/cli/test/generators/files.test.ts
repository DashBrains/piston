import { execFile } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { copyModelsFixture, runPiston } from '../support/models-fixture.js'

const exec = promisify(execFile)
const cli = path.resolve(import.meta.dirname, '../..')
const repo = path.resolve(cli, '../..')

let root = ''

beforeEach(() => {
  root = copyModelsFixture()
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function write(file: string, content: string): void {
  const fullPath = path.join(root, file)
  mkdirSync(path.dirname(fullPath), { recursive: true })
  writeFileSync(fullPath, content)
}

function read(file: string): string {
  return readFileSync(path.join(root, file), 'utf8')
}

function has(file: string): boolean {
  return existsSync(path.join(root, file))
}

function run(...args: string[]) {
  return runPiston(root, args)
}

function addPackages(...names: string[]): void {
  const manifest = JSON.parse(read('package.json')) as {
    dependencies: Record<string, string>
  }

  for (const name of names) manifest.dependencies[name] = 'workspace:*'

  write('package.json', `${JSON.stringify(manifest, null, 2)}\n`)
}

async function check(tool: string, args: string[]): Promise<string> {
  try {
    const result = await exec(process.execPath, [tool, ...args], {
      cwd: root,
      env: { ...process.env, NO_COLOR: '1', PWD: root },
      timeout: 45_000,
    })

    return result.stdout
  } catch (cause) {
    if (
      cause instanceof Error &&
      'stdout' in cause &&
      typeof cause.stdout === 'string'
    ) {
      const stderr =
        'stderr' in cause && typeof cause.stderr === 'string'
          ? cause.stderr
          : ''

      throw new Error(`${cause.message}\n${cause.stdout}\n${stderr}`, { cause })
    }

    throw cause
  }
}

test('model, resource and scaffold require @pistonjs/storage only when a file field is used', async () => {
  for (const generator of ['model', 'resource', 'scaffold']) {
    const result = await run(
      'g',
      generator,
      'Invoice',
      'pdf:file:required',
      '--no-migration',
    )

    expect(result).toMatchObject({ status: 1, stdout: '' })
    expect(result.stderr).toContain('@pistonjs/storage')
    expect(has('app/models/invoice.ts')).toBe(false)
  }

  expect(
    await run('g', 'model', 'Tag', 'name:string:required', '--no-migration'),
  ).toMatchObject({ status: 0, stderr: '' })

  // Forms use z.file() from Zod and work without @pistonjs/storage.
  expect(
    await run(
      'g',
      'form',
      'ImportForm',
      'csv:file:required:max=10mb:mime=text/csv,text/plain',
      'notes:file',
    ),
  ).toMatchObject({ status: 0, stderr: '' })

  expect(read('app/forms/import_form.ts')).toBe(
    [
      "import * as z from 'zod'",
      '',
      'export class ImportForm extends ApplicationForm.fields({',
      "  csv: z.file().max(10485760).mime(['text/csv', 'text/plain']),",
      '  notes: z.file().optional(),',
      '}) {}',
      '',
    ].join('\n'),
  )

  expect(read('test/forms/import_form_test.ts')).toContain(
    "csv: sampleFile('text/csv'),",
  )

  expect(read('test/forms/import_form_test.ts')).toContain(
    'notes: sampleFile(),',
  )
})

test('scaffold generates public files, download actions, collision renames and remove checkboxes', async () => {
  addPackages('@pistonjs/storage')

  const result = await run(
    'g',
    'scaffold',
    'Invoice',
    'title:string:required',
    'pdf:file:required:max=10mb:mime=application/pdf',
    'image:file:public:mime=image/png,image/jpeg',
    'cover_photo:file:public:mime=image/png',
    'brochure:file:public:mime=application/pdf',
    'form:file',
    'edit:file',
    'secret:file:hidden',
    '--no-migration',
  )

  expect(result).toMatchObject({ status: 0, stderr: '' })

  const model = read('app/models/invoice.ts')

  expect(model).toContain(
    "pdf: file().required().max('10mb').mime(['application/pdf']),",
  )

  expect(model).toContain(
    "image: file().mime(['image/png', 'image/jpeg']).public(),",
  )

  expect(model).toContain(
    "brochure: file().mime(['application/pdf']).public(),",
  )

  expect(model).toContain('form: file(),')
  expect(model).toContain('edit: file(),')
  expect(model).toContain('secret: file().hidden(),')

  const controller = read('app/controllers/invoices_controller.ts')
  expect(controller).toContain("import * as z from 'zod'")
  expect(controller).toContain('async pdf()')
  expect(controller).toContain('return record.pdf')
  expect(controller).toContain('async formFile()')

  expect(controller).toContain(
    'if (record.form === null) throw new RouteNotFound()',
  )

  expect(controller).toContain('async editFile()')

  expect(controller).toContain(
    'if (record.edit === null) throw new RouteNotFound()',
  )

  expect(controller).not.toContain('async image()')
  expect(controller).not.toContain('async brochure()')
  expect(controller).not.toContain('async secret()')
  expect(controller).toContain('remove_image: z.boolean().optional()')
  expect(controller).not.toContain('remove_pdf')

  const show = read('app/views/invoices/show.tsx')
  expect(show).toContain("pathTo(InvoicesController, 'pdf', record.id)")
  expect(show).toContain('{record.pdf.name}')

  expect(show.match(/alt=\{heading\}/g)).toHaveLength(2)

  expect(show).toContain(
    '<a href={record.brochure.url()}>{record.brochure.name}</a>',
  )

  expect(show).toContain("pathTo(InvoicesController, 'formFile', record.id)")
  expect(show).toContain("pathTo(InvoicesController, 'editFile', record.id)")
  expect(show).not.toContain('secret')

  const form = read('app/views/invoices/form.tsx')
  expect(form).toContain('encType="multipart/form-data"')

  expect(form).toContain('action={record ? `${action}?_method=PATCH` : action}')

  expect(form).not.toContain('name="_method"')
  expect(form).toContain('name="remove_image"')
  expect(form).not.toContain('name="remove_pdf"')

  const tests = read('test/controllers/invoices_controller_test.ts')
  expect(tests).toContain('`${collection}/${record.id}/form_file`')
  expect(tests).toContain('`${collection}/${record.id}/edit_file`')

  const routes = read('config/routes.ts')

  expect(routes).toBe(
    [
      'export default routes((r) => {',
      '  r.use(publicFiles())',
      "  r.root(PostsController, 'index')",
      '  r.resources(InvoicesController)',
      "  r.get('/invoices/:id/pdf', InvoicesController, 'pdf')",
      "  r.get('/invoices/:id/form_file', InvoicesController, 'formFile')",
      "  r.get('/invoices/:id/edit_file', InvoicesController, 'editFile')",
      '})',
      '',
    ].join('\n'),
  )

  const generatedFiles = [
    'app/models/invoice.ts',
    'app/controllers/invoices_controller.ts',
    'app/views/invoices/index.tsx',
    'app/views/invoices/show.tsx',
    'app/views/invoices/new.tsx',
    'app/views/invoices/edit.tsx',
    'app/views/invoices/form.tsx',
    'test/models/invoice_test.ts',
    'test/factories/invoice_factory.ts',
    'test/controllers/invoices_controller_test.ts',
    'config/routes.ts',
  ]

  await check(path.join(repo, 'node_modules/prettier/bin/prettier.cjs'), [
    '--check',
    ...generatedFiles,
  ])

  await check(path.join(repo, 'node_modules/eslint/bin/eslint.js'), [
    '--no-ignore',
    '--max-warnings',
    '0',
    ...generatedFiles,
  ])

  mkdirSync(path.join(root, 'node_modules/@pistonjs'), { recursive: true })
  symlinkSync(cli, path.join(root, 'node_modules/@pistonjs/cli'), 'dir')

  write(
    'tsconfig.json',
    JSON.stringify({
      extends: '../../../../../examples/blog/tsconfig.json',
      include: [
        'app',
        'config',
        'test',
        'test/.piston/names.ts',
        '.piston/**/*',
      ],
    }),
  )

  expect(await run('types')).toMatchObject({ status: 0, stderr: '' })

  // Uses the same declaration shape that writeTestNames() generates during vitest.
  write(
    'test/.piston/names.ts',
    `export {}

declare global {
  const assertInvalid: typeof import('@pistonjs/cli/testing').assertInvalid
  const assertRedirect: typeof import('@pistonjs/cli/testing').assertRedirect
  const factory: typeof import('@pistonjs/cli/testing').factory
  const request: typeof import('@pistonjs/cli/testing').request
  const sampleFile: typeof import('@pistonjs/cli/testing').sampleFile
  const InvoiceFactory: typeof import('../factories/invoice_factory.js').InvoiceFactory
}
`,
  )

  await check(path.join(cli, 'node_modules/typescript/bin/tsc'), [
    '--noEmit',
    '-p',
    root,
  ])
})

test('file-cleanup generator discovers D1 file models, excludes object models and updates schedule', async () => {
  expect((await run('--help')).stdout).toContain('piston generate file-cleanup')

  const missingDeps = await run('g', 'file-cleanup')
  expect(missingDeps).toMatchObject({ status: 1, stdout: '' })
  expect(missingDeps.stderr).toContain('@pistonjs/jobs')

  addPackages('@pistonjs/jobs')
  const missingStorage = await run('g', 'file-cleanup')
  expect(missingStorage).toMatchObject({ status: 1, stdout: '' })
  expect(missingStorage.stderr).toContain('@pistonjs/storage')

  addPackages('@pistonjs/storage', '@pistonjs/objects')

  // No file models yet: says so and writes nothing.
  const empty = await run('g', 'file-cleanup')

  expect(empty).toMatchObject({
    status: 0,
    stdout: 'No models in app/models have file fields.',
    stderr: '',
  })

  expect(has('app/jobs')).toBe(false)
  expect(has('config/schedule.ts')).toBe(false)

  // A Durable Object model with a file field must not be included in D1 cleanup.
  write(
    'app/models/photo.ts',
    'export class Photo extends ApplicationModel.fields({ image: file() }) {}\n',
  )

  write(
    'app/objects/gallery.ts',
    'export class Gallery extends DurableObject {\n  static models = [Photo]\n}\n',
  )

  const onlyObjectModel = await run('g', 'file-cleanup')

  expect(onlyObjectModel).toMatchObject({
    status: 0,
    stdout: 'No models in app/models have file fields.',
    stderr: '',
  })

  expect(has('app/jobs')).toBe(false)

  // Add a D1 model with a file field.
  write(
    'app/models/invoice.ts',
    'export class Invoice extends ApplicationModel.fields({ pdf: file().required() }) {}\n',
  )

  const dryRun = await run('g', 'file-cleanup', '--dry-run')
  expect(dryRun).toMatchObject({ status: 0, stderr: '' })
  expect(dryRun.stdout).toContain('create  app/jobs/application_job.ts')
  expect(dryRun.stdout).toContain('create  app/jobs/clean_up_files_job.ts')

  expect(dryRun.stdout).toContain(
    'create  test/jobs/clean_up_files_job_test.ts',
  )

  expect(dryRun.stdout).toContain('create  config/schedule.ts')
  expect(has('app/jobs')).toBe(false)
  expect(has('config/schedule.ts')).toBe(false)

  const created = await run('g', 'file-cleanup')
  expect(created).toMatchObject({ status: 0, stderr: '' })

  expect(read('app/jobs/clean_up_files_job.ts')).toBe(
    [
      'export class CleanUpFilesJob extends ApplicationJob {',
      '  async perform(): Promise<void> {',
      '    await removeUnusedFiles(Invoice)',
      '  }',
      '}',
      '',
    ].join('\n'),
  )

  expect(read('test/jobs/clean_up_files_job_test.ts')).toBe(
    [
      "import { test } from 'vitest'",
      '',
      "test('CleanUpFilesJob runs', async () => {",
      '  await CleanUpFilesJob.later()',
      '  assertEnqueued(CleanUpFilesJob)',
      '  await runJobs()',
      '})',
      '',
    ].join('\n'),
  )

  expect(read('config/schedule.ts')).toBe(
    [
      'export default schedule((every) => {',
      "  every.day({ at: '03:00' }).run(CleanUpFilesJob)",
      '})',
      '',
    ].join('\n'),
  )

  // Re-running with the same models is identical.
  const identical = await run('g', 'file-cleanup')
  expect(identical).toMatchObject({ status: 0, stderr: '' })

  expect(identical.stdout).toContain(
    'identical  app/jobs/clean_up_files_job.ts',
  )

  expect(identical.stdout).toContain('identical  config/schedule.ts')

  // Adding a second D1 file model causes a conflict, handled by --skip / --force.
  write(
    'app/models/attachment.ts',
    'export class Attachment extends ApplicationModel.fields({ data: file() }) {}\n',
  )

  const conflict = await run('g', 'file-cleanup')
  expect(conflict).toMatchObject({ status: 1, stdout: '' })
  expect(conflict.stderr).toContain('app/jobs/clean_up_files_job.ts')

  const skipped = await run('g', 'file-cleanup', '--skip')
  expect(skipped).toMatchObject({ status: 0, stderr: '' })
  expect(skipped.stdout).toContain('skip  app/jobs/clean_up_files_job.ts')
  expect(read('app/jobs/clean_up_files_job.ts')).not.toContain('Attachment')

  const forced = await run('g', 'file-cleanup', '--force')
  expect(forced).toMatchObject({ status: 0, stderr: '' })
  expect(forced.stdout).toContain('overwrite  app/jobs/clean_up_files_job.ts')
  expect(forced.stdout).toContain('identical  config/schedule.ts')

  expect(read('app/jobs/clean_up_files_job.ts')).toBe(
    [
      'export class CleanUpFilesJob extends ApplicationJob {',
      '  async perform(): Promise<void> {',
      '    await removeUnusedFiles(Attachment)',
      '    await removeUnusedFiles(Invoice)',
      '  }',
      '}',
      '',
    ].join('\n'),
  )

  // Existing schedule file with another job gets appended to.
  write(
    'config/schedule.ts',
    'export default schedule((every) => {\n  every.hours(1).run(OtherJob)\n})\n',
  )

  const appended = await run('g', 'file-cleanup')
  expect(appended).toMatchObject({ status: 0, stderr: '' })

  expect(read('config/schedule.ts')).toBe(
    [
      'export default schedule((every) => {',
      '  every.hours(1).run(OtherJob)',
      "  every.day({ at: '03:00' }).run(CleanUpFilesJob)",
      '})',
      '',
    ].join('\n'),
  )

  // Unusual schedule file prints the manual instruction instead of editing.
  write('config/schedule.ts', 'export default schedule(draw)\n')
  const manual = await run('g', 'file-cleanup')
  expect(manual).toMatchObject({ status: 0, stderr: '' })

  expect(manual.stdout).toContain(
    "Add every.day({ at: '03:00' }).run(CleanUpFilesJob) to config/schedule.ts.",
  )

  expect(read('config/schedule.ts')).toBe('export default schedule(draw)\n')
})

test('generated file scaffold, resource, form and cleanup job run in workerd', async () => {
  mkdirSync(path.join(root, 'node_modules/@pistonjs'), { recursive: true })
  symlinkSync(cli, path.join(root, 'node_modules/@pistonjs/cli'), 'dir')
  addPackages('@pistonjs/storage', '@pistonjs/jobs')

  expect(
    await run(
      'g',
      'scaffold',
      'Invoice',
      'title:string:required',
      'pdf:file:required',
      'note:file',
      'image:file:public:mime=image/png',
    ),
  ).toMatchObject({ status: 0, stderr: '' })

  expect(
    await run(
      'g',
      'resource',
      'Asset',
      'name:string:required',
      'attachment:file:required:mime=image/png',
    ),
  ).toMatchObject({ status: 0, stderr: '' })

  expect(
    await run(
      'g',
      'form',
      'ImportForm',
      'csv:file:required:max=10mb:mime=text/csv',
    ),
  ).toMatchObject({ status: 0, stderr: '' })

  expect(await run('g', 'file-cleanup')).toMatchObject({
    status: 0,
    stderr: '',
  })

  expect(await run('db', 'migrate')).toMatchObject({ status: 0, stderr: '' })

  const invoiceTests = 'test/controllers/invoices_controller_test.ts'

  write(
    invoiceTests,
    `${read(invoiceTests)}
test('the edit form shows stored file names and only offers removal for existing files', async () => {
  const pdf = sampleFile()
  const withoutNote = await InvoiceFactory.create({ pdf, note: null })

  const withNote = await InvoiceFactory.create({
    pdf,
    note: new File(['note'], 'invoice-note.txt', { type: 'text/plain' }),
  })

  const empty = await (
    await request.get(\`\${collection}/\${withoutNote.id}/edit\`)
  ).text()

  expect(empty).toContain(\`Stored file: \${pdf.name}\`)
  expect(empty).not.toContain('name="remove_pdf"')
  expect(empty).not.toContain('name="remove_note"')

  const filled = await (
    await request.get(\`\${collection}/\${withNote.id}/edit\`)
  ).text()

  expect(filled).toContain('Stored file: invoice-note.txt')
  expect(filled).toContain('name="remove_note"')
})

test('a public image describes the record', async () => {
  const record = await InvoiceFactory.create({ title: 'April invoice' })

  const response = await request.get(\`\${collection}/\${record.id}\`)
  const page = await response.text()

  expect(page).toContain('alt="April invoice"')
})
`,
  )

  write(
    'vitest.config.ts',
    `import { pistonTest } from '${path.join(cli, 'dist/vitest/index.js')}'

export default {
  plugins: [pistonTest()],
}
`,
  )

  write(
    'tsconfig.json',
    JSON.stringify({
      extends: '../../../../../examples/blog/tsconfig.json',
      include: [
        'app',
        'config',
        'test',
        'test/.piston/names.ts',
        '.piston/**/*',
      ],
    }),
  )

  const tested = await check(path.join(cli, 'node_modules/vitest/vitest.mjs'), [
    'run',
    '--maxWorkers=1',
  ])

  expect(tested).toMatch(/Test Files\s+6 passed \(6\)/)

  await check(path.join(cli, 'node_modules/typescript/bin/tsc'), [
    '--noEmit',
    '-p',
    root,
  ])

  const generatedFiles = [
    'app/models/invoice.ts',
    'app/controllers/invoices_controller.ts',
    'app/views/invoices/index.tsx',
    'app/views/invoices/show.tsx',
    'app/views/invoices/new.tsx',
    'app/views/invoices/edit.tsx',
    'app/views/invoices/form.tsx',
    'test/models/invoice_test.ts',
    'test/factories/invoice_factory.ts',
    'test/controllers/invoices_controller_test.ts',
    'app/models/asset.ts',
    'app/controllers/assets_controller.ts',
    'test/models/asset_test.ts',
    'test/factories/asset_factory.ts',
    'test/controllers/assets_controller_test.ts',
    'app/forms/import_form.ts',
    'test/forms/import_form_test.ts',
    'app/jobs/application_job.ts',
    'app/jobs/clean_up_files_job.ts',
    'test/jobs/clean_up_files_job_test.ts',
    'config/routes.ts',
    'config/schedule.ts',
  ]

  await check(path.join(repo, 'node_modules/prettier/bin/prettier.cjs'), [
    '--check',
    ...generatedFiles,
  ])

  await check(path.join(repo, 'node_modules/eslint/bin/eslint.js'), [
    '--no-ignore',
    '--max-warnings',
    '0',
    ...generatedFiles,
  ])

  write(
    'vite.config.ts',
    `import { piston } from '${path.join(cli, 'dist/vite/index.js')}'

export default { plugins: [piston()] }
`,
  )

  await check(path.join(cli, 'node_modules/vite/bin/vite.js'), ['build'])
}, 120_000)
