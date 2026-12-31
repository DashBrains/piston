import { type ParsedField } from './fields.js'
import { type GeneratorName } from './names.js'
import { propertyLines, sample } from './templates.js'
import { type GeneratedFile } from './writer.js'

/** Factory integration lives here until the testing API lands. */
export function modelFactory(
  { className, stem }: GeneratorName,
  fields: readonly ParsedField[],
): GeneratedFile {
  const requiredParents = fields.filter(
    (field) => field.type === 'references' && field.required,
  )

  const takesValues = requiredParents.length > 0
  const takesIndex = fields.some(indexed)

  const args = [takesIndex ? 'index' : '', takesValues ? 'values' : ''].filter(
    Boolean,
  )

  const parameters = args.length === 0 ? '()' : `({ ${args.join(', ')} })`
  const declaration = `export const ${className}Factory = factory(`
  const callback = `${parameters} => `
  const opening = takesValues ? '{' : fields.length === 0 ? '({})' : '({'
  const prefix = `${declaration}${className}, ${callback}${opening}`
  const long = prefix.length + (fields.length === 0 ? 1 : 0) > 80
  const outer = long ? '  ' : ''

  const start = long
    ? [declaration, `  ${className},`, `  ${callback}${opening}`]
    : [prefix]

  const indent = outer + (takesValues ? '    ' : '  ')

  const properties = propertyLines(
    fields,
    (field) => {
      if (field.type === 'references')
        return field.required ? `values.${field.inputName}` : 'null'
      if (indexed(field)) return `\`${className} \${index}\``

      return sample(field)
    },
    indent,
  )

  const end = long ? [')', ''] : ['']

  if (takesValues) {
    for (const { inputName } of requiredParents) {
      const message = `'Pass ${inputName} when creating a ${className}.'`
      const line = `${outer}    throw new Error(${message})`

      start.push(
        `${outer}  if (values.${inputName} == null) {`,
        ...(line.length <= 80
          ? [line]
          : [
              `${outer}    throw new Error(`,
              `${outer}      ${message},`,
              `${outer}    )`,
            ]),
        `${outer}  }`,
      )
    }

    start.push(
      '',
      `${outer}  return {`,
      ...properties,
      `${outer}  }`,
      `${outer}}${long ? ',' : ')'}`,
    )
  } else if (fields.length === 0) {
    start[start.length - 1] += long ? ',' : ')'
  } else {
    start.push(...properties, `${outer}})${long ? ',' : ')'}`)
  }

  return {
    path: `test/factories/${stem}_factory.ts`,
    content: [...start, ...end].join('\n'),
  }
}

function indexed(field: ParsedField): boolean {
  return (
    field.type === 'string' &&
    field.min === undefined &&
    field.max === undefined &&
    field.defaultValue === undefined
  )
}
