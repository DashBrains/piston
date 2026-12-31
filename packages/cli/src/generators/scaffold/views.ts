import { appNameOf } from '../../autoload/app-classes.js'
import { literal } from '../field-values.js'
import { type ParsedField } from '../fields.js'
import { visible } from '../model-action.js'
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

export function scaffoldViews(subject: ModelController): Views {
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
${details.map(detail).join('\n')}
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
  const editSignature = `export function ${appNameOf(`app/views/${resource}/edit.tsx`)}(${editProps}) {`

  const edit = view(
    'edit',
    editSignature.length <= 80
      ? editProps
      : `{
  record,
  form,
}: {
  record: ${model.className}
  form: ${formType}
}`,
    `    <>
      <title>Edit ${lowerSingle}</title>
      <h1>Edit ${lowerSingle}</h1>
${tag('      ', formName, [`action={${route('update')}}`, 'method="PATCH"', 'form={form}'], true)}
      <p>
${link(route('show'), `Back to ${lowerSingle}`, '        ')}
      </p>
    </>`,
  )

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
  method,
  form,
}: {
  action: string
  method?: 'PATCH'
  form: ${formType}
}`,
      `    <form action={action} method="post">
      {method && <input type="hidden" name="_method" value={method} />}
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

function detail(field: ParsedField): string {
  const property = `record.${field.inputName}`

  const value =
    field.type === 'datetime'
      ? `${property}?.toISOString() ?? ''`
      : `String(${property} ?? '')`

  return [
    `          <dt>${fieldLabel(field.inputName)}</dt>`,
    ...element('          ', 'dd', `{${value}}`),
  ].join('\n')
}

function formField(field: ParsedField): string {
  const { inputName } = field
  const key = literal(inputName)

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

  return [
    '      <div>',
    ...element(
      '        ',
      `label {...form.label(${key})}`,
      fieldLabel(inputName),
      'label',
    ),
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
    tag('        ', 'p', [`{...form.error(${key})}`], true),
    '      </div>',
  ].join('\n')
}

function link(path: string, text: string, indent: string): string {
  return element(indent, `a href={${path}}`, text, 'a').join('\n')
}

function element(
  indent: string,
  opening: string,
  text: string,
  name = opening,
): string[] {
  const line = `${indent}<${opening}>${text}</${name}>`

  return line.length <= 80
    ? [line]
    : [`${indent}<${opening}>`, `${indent}  ${text}`, `${indent}</${name}>`]
}

function tag(
  indent: string,
  name: string,
  props: readonly string[],
  closed = false,
): string {
  const end = closed ? '/>' : '>'
  const line = `${indent}<${name} ${props.join(' ')}${closed ? ' ' : ''}${end}`

  return line.length <= 80
    ? line
    : [
        `${indent}<${name}`,
        ...props.map((prop) => `${indent}  ${prop}`),
        `${indent}${end}`,
      ].join('\n')
}
