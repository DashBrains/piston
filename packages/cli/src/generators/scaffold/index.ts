import { controllerFile } from '../controller.js'
import { type FileField } from '../fields.js'
import { type DownloadAction, permit } from '../model-action.js'
import { type ModelController } from '../model-controller.js'
import { type GeneratedFile } from '../writer.js'
import { scaffoldTest } from './test.js'
import { scaffoldViews } from './views.js'

export function scaffoldFiles(
  subject: ModelController,
  downloads: readonly DownloadAction[],
): readonly [GeneratedFile, ...GeneratedFile[]] {
  const {
    controller,
    base,
    fields,
    model: { className: model },
  } = subject

  const controllerName = controller.className
  const views = scaffoldViews(subject, downloads)
  const input = fields.length === 0 ? '{}' : 'input'
  const find = `    const record = await ${model}.find(this.params.id)`
  const createInput = permit(model, fields)
  const updateInput = permit('record', fields)

  const optionalFiles = fields.filter(
    (field): field is FileField => field.type === 'file' && !field.required,
  )

  function redirect(action: 'show' | 'index'): string {
    const args = [
      controllerName,
      `'${action}'`,
      ...(action === 'show' ? ['record.id'] : []),
    ]

    return `    return this.redirect(pathTo(${args.join(', ')}))`
  }

  const removeLines =
    optionalFiles.length === 0
      ? []
      : [
          '    const remove = await this.params.parse(',
          `      z.object({ ${optionalFiles.map(({ inputName }) => `remove_${inputName}: z.boolean().optional()`).join(', ')} }),`,
          '    )',
          '',
          ...optionalFiles.map(
            ({ inputName }) =>
              `    if (remove.remove_${inputName} && !input.${inputName}) input.${inputName} = null`,
          ),
          '',
        ]

  const methods = [
    [
      '  async index() {',
      `    const records = await ${model}.order('createdAt', 'desc')`,
      '',
      `    return this.render(${views.index.name}, { records })`,
      '  }',
    ],
    [
      '  new() {',
      `    return this.render(${views.new.name}, { form: this.form(${model}) })`,
      '  }',
    ],
    [
      '  async create() {',
      ...(createInput.length === 0 ? [] : [...createInput, '']),
      `    const record = await ${model}.create(${input})`,
      '',
      redirect('show'),
      '  }',
    ],
    [
      '  async show() {',
      find,
      '',
      `    return this.render(${views.show.name}, { record })`,
      '  }',
    ],
    [
      '  async edit() {',
      find,
      '',
      `    return this.render(${views.edit.name}, { record, form: this.form(record) })`,
      '  }',
    ],
    [
      '  async update() {',
      find,
      ...(updateInput.length === 0 ? [] : ['', ...updateInput, '']),
      ...removeLines,
      `    await record.update(${input})`,
      '',
      redirect('show'),
      '  }',
    ],
    [
      '  async destroy() {',
      find,
      '    await record.destroy()',
      '',
      redirect('index'),
      '  }',
    ],
    ...downloads.map(({ field, action }) => [
      `  async ${action}() {`,
      find,
      '',
      ...(field.required
        ? []
        : [
            `    if (record.${field.name} === null) throw new RouteNotFound()`,
            '',
          ]),
      `    return record.${field.name}`,
      '  }',
    ]),
  ]

  const file = controllerFile(
    controller,
    base,
    methods.map((lines) => lines.join('\n')),
  )

  const controllerWithImports: GeneratedFile =
    optionalFiles.length === 0
      ? file
      : { ...file, content: `import * as z from 'zod'\n\n${file.content}` }

  return [
    controllerWithImports,
    ...Object.values(views),
    {
      path: `test/controllers/${controller.stem}_test.ts`,
      content: scaffoldTest(subject, downloads),
    },
  ]
}
