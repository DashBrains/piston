import MagicString, { type SourceMap } from 'magic-string'
import { type ESTree } from 'vite'
import { type AppClasses } from './app-classes.js'
import { classesFile, loadedClassesFile } from './generated-files.js'
import { findUsedNames } from './used-names.js'

export interface SourceFile {
  /** The path inside the application, such as `app/models/post.ts`. */
  readonly path: string
  readonly code: string
  readonly program: ESTree.Program
}

/**
 * Adds the imports that an application file leaves out. A class that the file
 * needs while it loads, such as a base class, comes from its own file. Any
 * other class comes from the file that receives them all once they have loaded,
 * so a base class can use its own subclass.
 */
export function addImports(
  file: SourceFile,
  root: string,
  classes: AppClasses,
  pistonNames: ReadonlyMap<string, string>,
): { code: string; map: SourceMap } {
  const { whileLoading, insideFunctions } = findUsedNames(file.program, [
    ...pistonNames.keys(),
    ...classes.keys(),
  ])

  const imports = loadsLast(file.path)
    ? [`import ${JSON.stringify(`${root}/${classesFile}`)};`]
    : []

  for (const name of new Set([...whileLoading, ...insideFunctions])) {
    const classFile = whileLoading.has(name)
      ? classes.get(name)
      : loadedClassesFile

    const from = pistonNames.get(name) ?? `${root}/${classFile}`

    imports.push(`import { ${name} } from ${JSON.stringify(from)};`)
  }

  const output = new MagicString(file.code)

  // Keep each import on its own line. Vite's import analysis rewrites import
  // specifiers without returning a source map in dev, which otherwise shifts
  // column offsets on line 1 and drops its source map entries.
  if (imports.length > 0) output.prepend(`${imports.join('\n')}\n`)

  return { code: output.toString(), map: output.generateMap({ hires: true }) }
}

/** Routes, seeds and tests use classes as they run, so every class loads first. */
function loadsLast(path: string): boolean {
  return (
    path === 'config/routes.ts' ||
    path === 'config/schedule.ts' ||
    path === 'db/seeds.ts' ||
    path.startsWith('test/')
  )
}
