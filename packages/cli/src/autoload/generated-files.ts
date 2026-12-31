import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { type AppClasses } from './app-classes.js'
import { pistonNames } from './piston-names.js'

const folder = '.piston'
const notice = '// Written by Piston. Do not edit or commit this file.'

/** The Worker's entry, relative to the application's root. */
export const workerEntry = `${folder}/worker.ts`

/** Writes the files that Vite, the editor and `tsc` read. */
export function writeGeneratedFiles(root: string, classes: AppClasses): void {
  mkdirSync(path.join(root, folder), { recursive: true })
  writeIfChanged(path.join(root, workerEntry), renderWorker(root, classes))

  writeIfChanged(
    path.join(root, folder, 'names.d.ts'),
    renderNames(root, classes),
  )
}

/** Loads every class before the routes, which use them. */
function renderWorker(root: string, classes: AppClasses): string {
  return [
    notice,
    ...[...classes.values()].map(
      (file) => `import '${fromFolder(root, file)}'`,
    ),
    `export { default } from '../config/routes'`,
    '',
  ].join('\n')
}

/**
 * Lists the autoloaded names. An import alias carries a class, its type and its
 * type parameters, so nothing else about the class is generated. `GlobalProps`
 * gives `exports.default` its type in `cloudflare:workers`.
 */
function renderNames(root: string, classes: AppClasses): string {
  const sources = new Map<string, string>(pistonNames)
  for (const [name, file] of classes) sources.set(name, fromFolder(root, file))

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
    `      mainModule: typeof import('./worker')`,
    '    }',
    '  }',
    '}',
    '',
  ].join('\n')
}

function fromFolder(root: string, file: string): string {
  const relative = path.relative(path.join(root, folder), file)

  return relative.split(path.sep).join('/').replace(/\.ts$/, '')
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
