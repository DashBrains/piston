import { realpathSync } from 'node:fs'
import path from 'node:path'
import { type ESTree, type Plugin, type ViteDevServer } from 'vite'
import { addImports } from './add-imports.js'
import { type AppClasses, findAppClasses } from './app-classes.js'
import { writeGeneratedFiles } from './generated-files.js'

/** Lets application code use its classes and Piston's without importing them. */
export function autoload(): Plugin {
  let root = ''
  let classes: AppClasses = new Map()

  function scan(): void {
    classes = findAppClasses(root)
    writeGeneratedFiles(root, classes)
  }

  return {
    name: 'piston:autoload',

    configResolved(config) {
      // Vite names files by their real path, even under a linked folder.
      root = realpathSync(config.root)
      scan()
    },

    configureServer(server) {
      rescanOnChange(server, root, scan)
    },

    transform(code, id) {
      const file = id.split('?', 1)[0] ?? id

      if (!isAppFile(root, file)) return

      const program = this.parse(code)
      requireClassExport(program, file, classes, root)

      return addImports({ path: file, code, program }, classes)
    },
  }
}

function isAppFile(root: string, file: string): boolean {
  return (
    /\.tsx?$/.test(file) &&
    ['app', 'config', 'test'].some((folder) =>
      file.startsWith(`${path.posix.join(root, folder)}/`),
    )
  )
}

function requireClassExport(
  program: ESTree.Program,
  file: string,
  classes: AppClasses,
  root: string,
): void {
  const expected = [...classes].find(([, path]) => path === file)?.[0]

  if (expected === undefined || exportedClasses(program).includes(expected)) {
    return
  }

  throw new Error(
    `${path.relative(root, file)} must export a class named ${expected}, as in "export class ${expected}".`,
  )
}

function exportedClasses(program: ESTree.Program): string[] {
  return program.body.flatMap((node) =>
    node.type === 'ExportNamedDeclaration' &&
    node.declaration?.type === 'ClassDeclaration' &&
    node.declaration.id
      ? [node.declaration.id.name]
      : [],
  )
}

/** Reloads the app when a class file appears or disappears. */
function rescanOnChange(
  server: ViteDevServer,
  root: string,
  scan: () => void,
): void {
  const reload = (file: string): void => {
    if (!file.startsWith(`${path.join(root, 'app')}${path.sep}`)) return

    try {
      scan()
    } catch (error) {
      server.config.logger.error((error as Error).message)

      return
    }

    for (const environment of Object.values(server.environments)) {
      environment.moduleGraph.invalidateAll()
      environment.hot.send({ type: 'full-reload' })
    }
  }

  server.watcher.on('add', reload)
  server.watcher.on('unlink', reload)
}
