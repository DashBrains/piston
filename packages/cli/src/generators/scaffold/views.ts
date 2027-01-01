import { appNameOf } from '../../autoload/app-classes.js'
import { literal } from '../field-values.js'
import { type FileField, type ParsedField } from '../fields.js'
import { type DownloadAction, isPublicImage, visible } from '../model-action.js'
import { type ModelController } from '../model-controller.js'
import { sentenceCase } from '../template-layout.js'
import { type GeneratedFile } from '../writer.js'

type Page = 'index' | 'show' | 'new' | 'edit' | 'form'
type Views = Record<Page, GeneratedFile & { readonly name: string }>

export function recordLabel(
  fields: readonly ParsedField[],
): ParsedField | undefined {
  return fields.find((field) => field.type === 'string' && visible(field))
}

export function scaffoldViews(
  subject: ModelController,
  downloadActions: readonly DownloadAction[],
): Views {
  const {
    model,
    controller: { className: controller },
    resource,
    fields,
  } = subject

  const formName = appNameOf(`app/views/${resource}/form.tsx`)
  const single = sentenceCase(model.stem)
  const lowerSingle = single.toLowerCase()
  const many = sentenceCase(resource)
  const lowerMany = many.toLowerCase()
  const label = recordLabel(fields)
  const fallback = `\`${single} #\${record.id}\``

  const heading =
    label === undefined
      ? fallback
      : label.required ||
          (label.type === 'string' && label.defaultValue !== undefined)
        ? `record.${label.name}`
        : `record.${label.name} ?? ${fallback}`

  const details = fields.filter((field) => visible(field) && field !== label)
  const hasFiles = fields.some((field) => field.type === 'file')

  const downloads = new Map(
    downloadActions.map(({ field, action }) => [field, action]),
  )

  function view(
    page: Page,
    props: string,
    html: string,
    before = '',
  ): Views[Page] {
    const path = `app/views/${resource}/${page}.tsx`
    const name = appNameOf(path)
    const signature = `export function ${name}(${props}) {`

    return {
      path,
      name,
      content: `${signature}\n${before}  return (\n${html}\n  )\n}\n`,
    }
  }

  function route(
    action: 'index' | 'show' | 'new' | 'create' | 'edit' | 'update' | 'destroy',
  ): string {
    return `pathTo(${controller}, '${action}'${['show', 'edit', 'update', 'destroy'].includes(action) ? ', record.id' : ''})`
  }

  const index = view(
    'index',
    `{ records }: { records: readonly ${model.className}[] }`,
    `    <>
      <title>${many}</title>
      <h1>${many}</h1>
      <p>
${link(route('new'), `New ${lowerSingle}`, '        ')}
      </p>
      {records.length === 0 ? (
        <p>No ${lowerMany} yet.</p>
      ) : (
        <ul>
          {records.map((record) => (
            <li key={record.id}>
${link(route('show'), `{${heading}}`, '              ')}
            </li>
          ))}
        </ul>
      )}
    </>`,
  )

  const show = view(
    'show',
    `{ record }: { record: ${model.className} }`,
    `    <>
      <title>{heading}</title>
      <article>
        <h1>{heading}</h1>${
          details.length === 0
            ? ''
            : `
        <dl>
${details.map((field) => detail(field, controller, downloads)).join('\n')}
        </dl>`
        }
      </article>
      <p>
${link(route('edit'), `Edit ${lowerSingle}`, '        ')}
      </p>
${tag('      ', 'form', [`action={${route('destroy')}}`, 'method="post"'])}
        <input type="hidden" name="_method" value="DELETE" />
        <button type="submit">Delete ${lowerSingle}</button>
      </form>
      <p>
${link(route('index'), `Back to ${lowerMany}`, '        ')}
      </p>
    </>`,
    `  const heading = ${heading}\n\n`,
  )

  const formType = `Form<${model.className}>`
  const editProps = `{ record, form }: { record: ${model.className}; form: ${formType} }`

  const editFormProps = [
    `action={${route('update')}}`,
    hasFiles ? 'record={record}' : 'method="PATCH"',
    'form={form}',
  ]

  const edit = view(
    'edit',
    editProps,
    `    <>
      <title>Edit ${lowerSingle}</title>
      <h1>Edit ${lowerSingle}</h1>
${tag('      ', formName, editFormProps, true)}
      <p>
${link(route('show'), `Back to ${lowerSingle}`, '        ')}
      </p>
    </>`,
  )

  const formOpen = hasFiles
    ? [
        '    <form',
        '      action={record ? `${action}?_method=PATCH` : action}',
        '      method="post"',
        '      encType="multipart/form-data"',
        '    >',
      ].join('\n')
    : [
        '    <form action={action} method="post">',
        '      {method && <input type="hidden" name="_method" value={method} />}',
      ].join('\n')

  return {
    index,
    show,
    new: view(
      'new',
      `{ form }: { form: ${formType} }`,
      `    <>
      <title>New ${lowerSingle}</title>
      <h1>New ${lowerSingle}</h1>
${tag('      ', formName, [`action={${route('create')}}`, 'form={form}'], true)}
      <p>
${link(route('index'), `Back to ${lowerMany}`, '        ')}
      </p>
    </>`,
    ),
    edit,
    form: view(
      'form',
      `{
  action,
  ${hasFiles ? 'record' : 'method'},
  form,
}: {
  action: string
  ${hasFiles ? `record?: ${model.className}` : "method?: 'PATCH'"}
  form: ${formType}
}`,
      `${formOpen}
      {form.errors('base').length > 0 && (
        <p role="alert">{form.errors('base').join(' ')}</p>
      )}${
        fields.length === 0
          ? ''
          : `
${fields.map(formField).join('\n')}`
      }
      <button type="submit">Save ${lowerSingle}</button>
    </form>`,
    ),
  }
}

function fieldLabel(inputName: string): string {
  return sentenceCase(
    inputName.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase(),
  )
}

function detail(
  field: ParsedField,
  controller: string,
  downloads: ReadonlyMap<FileField, string>,
): string {
  const property = `record.${field.inputName}`

  if (field.type === 'file') {
    const action = downloads.get(field)

    if (!field.public && action === undefined) {
      throw new Error(`No download action for ${field.name}.`)
    }

    const href =
      action === undefined
        ? `${property}.url()`
        : `pathTo(${controller}, ${literal(action)}, record.id)`

    const body = isPublicImage(field)
      ? `<img src={${href}} alt={heading} />`
      : `<a href={${href}}>{${property}.name}</a>`

    const content = field.required
      ? `            ${body}`
      : `            {${property} && (${body})}`

    return [
      `          <dt>${fieldLabel(field.inputName)}</dt>`,
      '          <dd>',
      content,
      '          </dd>',
    ].join('\n')
  }

  const value =
    field.type === 'datetime'
      ? `${property}?.toISOString() ?? ''`
      : `String(${property} ?? '')`

  return [
    `          <dt>${fieldLabel(field.inputName)}</dt>`,
    `          <dd>{${value}}</dd>`,
  ].join('\n')
}

function formField(field: ParsedField): string {
  const { inputName } = field
  const key = literal(inputName)
  const label = fieldLabel(inputName)

  const control =
    field.type === 'text'
      ? tag(
          '        ',
          'textarea',
          [`{...form.textarea(${key})}`, 'rows={10}'],
          true,
        )
      : tag(
          '        ',
          'input',
          [
            `{...form.input(${key})}`,
            ...(field.type === 'references' ? ['type="number"'] : []),
            ...(field.type === 'boolean' && field.hidden
              ? ['value="true"']
              : []),
          ],
          true,
        )

  const stored = field.type === 'file' ? storedFile(field, label) : []

  return [
    '      <div>',
    `        <label {...form.label(${key})}>${label}</label>`,
    ...(field.type === 'boolean'
      ? [
          tag(
            '        ',
            'input',
            ['type="hidden"', `name="${inputName}"`, 'value="false"'],
            true,
          ),
        ]
      : []),
    control,
    ...stored,
    tag('        ', 'p', [`{...form.error(${key})}`], true),
    '      </div>',
  ].join('\n')
}

function storedFile(field: FileField, label: string): string[] {
  const property = `record.${field.name}`
  const info = `<p>Stored file: {${property}.name}</p>`

  if (field.required) return [`        {record && ${info}}`]

  return [
    `        {record?.${field.name} && (`,
    '          <>',
    `            ${info}`,
    '            <label>',
    `              <input type="checkbox" name="remove_${field.inputName}" value="true" />`,
    `              Remove ${label.toLowerCase()}`,
    '            </label>',
    '          </>',
    '        )}',
  ]
}

function link(path: string, text: string, indent: string): string {
  return `${indent}<a href={${path}}>${text}</a>`
}

function tag(
  indent: string,
  name: string,
  props: readonly string[],
  closed = false,
): string {
  const end = closed ? '/>' : '>'

  return `${indent}<${name} ${props.join(' ')}${closed ? ' ' : ''}${end}`
}
