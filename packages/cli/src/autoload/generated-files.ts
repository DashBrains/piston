import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { type AppClasses } from './app-classes.js'
import { pistonNames } from './piston-names.js'
import { renderRuntimeTypes } from './runtime-types.js'

const folder = '.piston'
const notice = '// Written by Piston. Do not edit or commit this file.'

/** The Worker's entry, relative to the application's root. */
export const workerEntry = `${folder}/worker.ts`

/** Loads and exports every class. */
export const classesFile = `${folder}/classes.js`

/** Exports every class, but only once all of them have loaded. */
export const loadedClassesFile = `${folder}/loaded-classes.js`

/** Writes the files that Vite, the editor and `tsc` read. */
export function writeGeneratedFiles(root: string, classes: AppClasses): void {
  const files = {
    [workerEntry]: renderWorker(),
    [classesFile]: renderClasses(classes),
    [loadedClassesFile]: renderLoadedClasses(classes),
    // Not a .d.ts file, because tsc skips errors in those by default.
    [`${folder}/names.ts`]: renderNames(classes),
    [`${folder}/runtime.d.ts`]: renderRuntimeTypes(new Set(classes.keys())),
  }

  mkdirSync(`${root}/${folder}`, { recursive: true })

  for (const [file, content] of Object.entries(files)) {
    writeIfChanged(`${root}/${file}`, content)
  }
}

function renderWorker(): string {
  return [
    notice,
    `import './classes.js'`,
    `export { default } from '../config/routes.js'`,
    '',
  ].join('\n')
}

function renderClasses(classes: AppClasses): string {
  const names = [...classes.keys()].join(', ')

  return [
    notice,
    `import { setClasses } from './loaded-classes.js'`,
    ...[...classes].map(
      ([name, file]) => `import { ${name} } from '${importPath(file)}'`,
    ),
    '',
    `setClasses({ ${names} })`,
    `export { ${names} }`,
    '',
  ].join('\n')
}

/**
 * This file imports no class, so two classes that use each other do not import
 * each other in a circle. Vite can stop on such a circle when two reloads
 * overlap.
 */
function renderLoadedClasses(classes: AppClasses): string {
  const names = [...classes.keys()]

  return [
    notice,
    ...names.map((name) => `export let ${name}`),
    '',
    'export function setClasses(classes) {',
    ...names.map((name) => `  ${name} = classes.${name}`),
    '}',
    '',
  ].join('\n')
}

/**
 * Lists the autoloaded names. An import alias carries a class, its type and its
 * type parameters, so nothing else about the class is generated. `GlobalProps`
 * gives `exports.default` its type in `cloudflare:workers`.
 */
function renderNames(classes: AppClasses): string {
  const sources = new Map<string, string>(pistonNames)
  for (const [name, file] of classes) sources.set(name, importPath(file))

  const modules = [...new Set(sources.values())]

  return [
    notice,
    ...modules.map(
      (from, index) => `import * as module${index} from '${from}'`,
    ),
    '',
    'declare global {',
    ...[...sources].map(
      ([name, from]) =>
        `  export import ${name} = module${modules.indexOf(from)}.${name}`,
    ),
    '  namespace Cloudflare {',
    '    interface GlobalProps {',
    `      mainModule: typeof import('./worker.js')`,
    '    }',
    '  }',
    '}',
    '',
  ].join('\n')
}

/** TypeScript and Vite both read `.js` as the `.ts` file beside it. */
function importPath(file: string): string {
  return `../${file.replace(/\.ts$/, '.js')}`
}

function writeIfChanged(file: string, content: string): void {
  if (readIfPresent(file) !== content) writeFileSync(file, content)
}

function readIfPresent(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined

    throw error
  }
}
