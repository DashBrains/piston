import MagicString, { type SourceMap } from 'magic-string'
import { type ESTree } from 'vite'
import { type AppClasses } from './app-classes.js'
import { classesFile, loadedClassesFile } from './generated-files.js'
import { pistonNames } from './piston-names.js'
import { findUsedNames } from './used-names.js'

export interface SourceFile {
  /** The path inside the application, such as `app/models/post.ts`. */
  readonly path: string
  readonly code: string
  readonly program: ESTree.Program
}

/** Adds the imports that an application file leaves out. */
export function addImports(
  file: SourceFile,
  root: string,
  classes: AppClasses,
): { code: string; map: SourceMap } {
  const { whileLoading, insideFunctions } = findUsedNames(file.program, [
    ...pistonNames.keys(),
    ...classes.keys(),
  ])

  const imports: string[] = []

  for (const name of new Set([...whileLoading, ...insideFunctions])) {
    const classFile = classes.get(name)

    const from =
      classFile === undefined
        ? pistonNames.get(name)
        : `${root}/${classSource(file.path, classFile, whileLoading.has(name))}`

    imports.push(`import { ${name} } from ${JSON.stringify(from)};`)
  }

  const output = new MagicString(file.code)
  output.prepend(imports.join(' '))

  return { code: output.toString(), map: output.generateMap({ hires: true }) }
}

/**
 * Picks the file that a class is imported from. Routes and tests run last, so
 * they load every class first. Any other file loads what it needs at once, such
 * as a base class, and waits for the rest. A base class can then use its own
 * subclass.
 */
function classSource(
  path: string,
  classFile: string,
  whileLoading: boolean,
): string {
  if (path === 'config/routes.ts' || path.startsWith('test/')) {
    return classesFile
  }

  return whileLoading ? classFile : loadedClassesFile
}
