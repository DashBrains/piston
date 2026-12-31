import MagicString, { type SourceMap } from 'magic-string'
import { type ESTree } from 'vite'
import { type AppClasses } from './app-classes.js'
import { findFreeNames } from './free-names.js'
import { pistonNames } from './piston-names.js'

export interface SourceFile {
  readonly path: string
  readonly code: string
  readonly program: ESTree.Program
}

/** Adds the imports that an application file leaves out. */
export function addImports(
  file: SourceFile,
  classes: AppClasses,
): { code: string; map: SourceMap } {
  const { whileLoading, insideFunctions } = findFreeNames(file.program)
  const output = new MagicString(file.code)
  const header: string[] = []

  for (const [name, from] of pistonNames) {
    if (whileLoading.has(name) || insideFunctions.has(name)) {
      header.push(importLine(name, from))
    }
  }

  const later: string[] = []

  for (const [name, from] of classes) {
    if (whileLoading.has(name)) header.push(importLine(name, from))
    else if (insideFunctions.has(name)) later.push(name)
  }

  if (later.length > 0) {
    header.push(
      `import { whenLoaded as __whenLoaded } from '@pistonjs/core/autoload';`,
      ...later.map(
        (name) =>
          `let ${name}; __whenLoaded('${name}', (value) => { ${name} = value });`,
      ),
    )
  }

  for (const [name, path] of classes) {
    if (path !== file.path) continue

    header.push(`import { define as __define } from '@pistonjs/core/autoload';`)
    output.append(`\n__define('${name}', ${name});`)
  }

  output.prepend(header.join(' '))

  return { code: output.toString(), map: output.generateMap({ hires: true }) }
}

function importLine(name: string, from: string): string {
  return `import { ${name} } from ${JSON.stringify(from)};`
}
