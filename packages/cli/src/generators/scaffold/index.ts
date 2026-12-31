import { controllerFile } from '../controller.js'
import { permit } from '../model-action.js'
import { type ModelController } from '../model-controller.js'
import { callLine } from '../template-layout.js'
import { type GeneratedFile } from '../writer.js'
import { scaffoldTest } from './test.js'
import { scaffoldViews } from './views.js'

export function scaffoldFiles(
  subject: ModelController,
): readonly [GeneratedFile, ...GeneratedFile[]] {
  const {
    controller,
    base,
    fields,
    model: { className: model },
  } = subject

  const controllerName = controller.className
  const views = scaffoldViews(subject)
  const input = fields.length === 0 ? '{}' : 'input'
  const find = `    const record = await ${model}.find(this.params.id)`
  const createInput = permit(model, fields)
  const updateInput = permit('record', fields)

  function redirect(action: 'show' | 'index'): readonly string[] {
    const args = [
      controllerName,
      `'${action}'`,
      ...(action === 'show' ? ['record.id'] : []),
    ]

    const path = `pathTo(${args.join(', ')})`

    return callLine('    return this.redirect', [path])
  }

  const methods = [
    [
      '  async index() {',
      `    const records = await ${model}.order('createdAt', 'desc')`,
      '',
      ...callLine('    return this.render', [views.index.name, '{ records }']),
      '  }',
    ],
    [
      '  new() {',
      ...callLine('    return this.render', [
        views.new.name,
        `{ form: this.form(${model}) }`,
      ]),
      '  }',
    ],
    [
      '  async create() {',
      ...(createInput.length === 0 ? [] : [...createInput, '']),
      `    const record = await ${model}.create(${input})`,
      '',
      ...redirect('show'),
      '  }',
    ],
    [
      '  async show() {',
      find,
      '',
      ...callLine('    return this.render', [views.show.name, '{ record }']),
      '  }',
    ],
    [
      '  async edit() {',
      find,
      '',
      ...callLine('    return this.render', [
        views.edit.name,
        '{ record, form: this.form(record) }',
      ]),
      '  }',
    ],
    [
      '  async update() {',
      find,
      ...(updateInput.length === 0 ? [] : ['', ...updateInput, '']),
      `    await record.update(${input})`,
      '',
      ...redirect('show'),
      '  }',
    ],
    [
      '  async destroy() {',
      find,
      '    await record.destroy()',
      '',
      ...redirect('index'),
      '  }',
    ],
  ]

  return [
    controllerFile(
      controller,
      base,
      methods.map((lines) => lines.join('\n')),
    ),
    ...Object.values(views),
    {
      path: `test/controllers/${controller.stem}_test.ts`,
      content: scaffoldTest(subject),
    },
  ]
}
