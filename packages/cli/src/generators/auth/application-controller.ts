import MagicString from 'magic-string'
import { parseSync } from 'vite'
import { readTarget } from '../../file-writes.js'
import { type GeneratedFile } from '../writer.js'

const file = 'app/controllers/application_controller.ts'

export async function planApplicationController(
  root: string,
): Promise<GeneratedFile | undefined> {
  const previous = await readTarget(root, file)

  if (previous === undefined) return undefined

  const { program, errors } = parseSync(file, previous)

  if (errors.length > 0) return undefined

  for (const statement of program.body) {
    const declaration =
      statement.type === 'ExportNamedDeclaration'
        ? statement.declaration
        : statement

    if (
      declaration?.type !== 'ClassDeclaration' ||
      declaration.id?.name !== 'ApplicationController'
    )
      continue

    const base = declaration.superClass

    if (base?.type !== 'Identifier') return undefined

    if (base.name === 'AuthenticatedController') {
      return {
        path: file,
        content: previous,
        edit: { verb: 'update', previous },
      }
    }

    if (base.name !== 'Controller' || declaration.superTypeArguments) {
      return undefined
    }

    return {
      path: file,
      content: new MagicString(previous)
        .overwrite(base.start, base.end, 'AuthenticatedController')
        .toString(),
      edit: { verb: 'update', previous, preserveFormatting: true },
    }
  }

  return undefined
}
