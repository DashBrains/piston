import { existsSync, realpathSync } from 'node:fs'
import path from 'node:path'
import {
  type ESTree,
  type Plugin,
  type ViteDevServer,
  normalizePath,
} from 'vite'
import {
  applicationPackages,
  jobsPackage,
  objectsPackage,
} from '../application-packages.js'
import { namesFor } from './piston-names.js'
import { addImports } from './add-imports.js'
import {
  type AppClasses,
  appNameOf,
  factoriesDirectory,
  findAppClasses,
  findFactories,
  isFactoryFile,
  isViewFile,
} from './app-classes.js'
import {
  classesFile,
  loadedClassesFile,
  renderClasses,
  renderLoadedClasses,
  writeGeneratedFiles,
} from './generated-files.js'
import { namesForTests, writeTestNames } from './test-names.js'

/** A class that a generator checks before it writes the file. */
export interface StagedClass {
  readonly path: string
  readonly content: string
}

interface AutoloadOptions {
  readonly routes?: boolean
  readonly tests?: boolean
  /** Nothing is written to `.piston/` while checking staged classes. */
  readonly staged?: readonly StagedClass[] | undefined
  /** Skips writing `.piston/` when a check only reads application classes. */
  readonly write?: boolean | undefined
}

/** Lets application code use its classes and Piston's without importing them. */
export function autoload({
  routes = true,
  tests = false,
  staged,
  write = true,
}: AutoloadOptions = {}): Plugin {
  const virtual = staged !== undefined || !write

  const stagedFiles = new Map(
    staged?.map(({ path, content }) => [path, content]),
  )

  let root = ''
  let classes: AppClasses = new Map()
  let pistonNames: ReadonlyMap<string, string> = new Map()
  let testNames: ReadonlyMap<string, string> = new Map()
  let problem: Error | undefined

  async function scan(): Promise<void> {
    if (routes) requireRoutes(root)

    const packages = applicationPackages(root)
    pistonNames = namesFor(packages)
    classes = findAppClasses(root)

    if (staged !== undefined) {
      const files = [
        ...new Set([...classes.values(), ...stagedFiles.keys()]),
      ].sort()

      classes = new Map(files.map((file) => [appNameOf(file), file]))

      return
    }

    if (!write) return

    await writeGeneratedFiles(root, classes, packages, pistonNames)

    if (tests) {
      const factories = findFactories(root, classes)

      const features = {
        jobs: packages.has(jobsPackage),
        objects: packages.has(objectsPackage),
      }

      testNames = new Map([
        ...pistonNames,
        ...namesForTests(factories, (file) => `${root}/${file}`, features),
      ])

      writeTestNames(root, factories, features)
    }
  }

  return {
    name: 'piston:autoload',

    // Runs before Cloudflare's plugin, which needs the entry file.
    async config(config) {
      // Vite names files by their real path, even under a linked folder.
      root = normalizePath(realpathSync(config.root ?? process.cwd()))
      await scan()

      // The bundle renames classes that share a name, and Piston derives
      // routes, tables and queues from class names.
      return { build: { rolldownOptions: { output: { keepNames: true } } } }
    },

    configureServer(server) {
      let pending = Promise.resolve()

      const rescan = (path: string): void => {
        const file = normalizePath(path)

        const isConfig = ['routes', 'schedule'].some(
          (name) => file === `${root}/config/${name}.ts`,
        )

        const isFactory =
          tests && file.startsWith(`${root}/${factoriesDirectory}/`)

        if (!isConfig && !isFactory && !file.startsWith(`${root}/app/`)) return

        pending = pending.then(async () => {
          try {
            problem = undefined
            await scan()
          } catch (error) {
            problem = error as Error
          }

          reload(server)
        })
      }

      server.watcher.on('add', rescan)
      server.watcher.on('unlink', rescan)
    },

    resolveId(id, importer) {
      if (!virtual) return

      let file = id

      if (id.startsWith('.') && importer !== undefined) {
        file = normalizePath(path.resolve(path.dirname(importer), id))
      } else if (id === `/${classesFile}` || id === `/${loadedClassesFile}`) {
        file = root + id
      }

      if (file.startsWith(`${root}/`)) {
        const relative = file.slice(root.length + 1).replace(/\.js$/, '.ts')

        if (stagedFiles.has(relative)) return `${root}/${relative}`
      }

      if (
        file === `${root}/${classesFile}` ||
        file === `${root}/${loadedClassesFile}`
      ) {
        return file
      }
    },

    load(id) {
      if (!virtual) return

      if (id === `${root}/${classesFile}`)
        return renderClasses(classes, pistonNames.has('file'))
      if (id === `${root}/${loadedClassesFile}`)
        return renderLoadedClasses(classes)

      if (id.startsWith(`${root}/`)) {
        return stagedFiles.get(id.slice(root.length + 1))
      }
    },

    transform(code, id) {
      const file = id.split('?', 1)[0] ?? id

      if (!isAppFile(root, file)) return
      if (problem) throw problem

      const program = this.parse(code)
      const relative = file.slice(root.length + 1)
      const inTests = tests && relative.startsWith('test/')
      requireAppExport(program, relative, inTests && isFactoryFile(relative))

      return addImports(
        { path: relative, code, program },
        root,
        classes,
        inTests ? testNames : pistonNames,
      )
    },
  }
}

/** Writes the type declarations that `tsc` needs, without starting Vite. */
export async function writeTypes(root: string): Promise<void> {
  requireRoutes(root)

  const packages = applicationPackages(root)
  const classes = findAppClasses(root)
  await writeGeneratedFiles(root, classes, packages, namesFor(packages))

  if (existsSync(`${root}/test`)) {
    writeTestNames(root, findFactories(root, classes), {
      jobs: packages.has(jobsPackage),
      objects: packages.has(objectsPackage),
    })
  }
}

function requireRoutes(root: string): void {
  if (existsSync(`${root}/config/routes.ts`)) return

  throw new Error(
    'config/routes.ts is missing. Create it with "export default routes((r) => { ... })".',
  )
}

function isAppFile(root: string, file: string): boolean {
  return (
    file === `${root}/db/seeds.ts` ||
    (/\.tsx?$/.test(file) &&
      ['app', 'config', 'test'].some((folder) =>
        file.startsWith(`${root}/${folder}/`),
      ))
  )
}

/** Loads the whole application again on the next request. */
function reload(server: ViteDevServer): void {
  for (const environment of Object.values(server.environments)) {
    environment.moduleGraph.invalidateAll()
    environment.hot.send({ type: 'full-reload' })
  }
}

function requireAppExport(
  program: ESTree.Program,
  file: string,
  factory: boolean,
): void {
  const view = isViewFile(file)

  if (
    !factory &&
    (!file.startsWith('app/') || (!view && !file.endsWith('.ts')))
  )
    return

  const name = appNameOf(file)

  if (exportedNames(program, view).includes(name)) return

  if (factory) {
    throw new Error(
      `${file} must export a factory named ${name}, as in "export const ${name} = factory(...)".`,
    )
  }

  if (view) {
    throw new Error(
      `${file} must export a view named ${name}, as in "export function ${name}".`,
    )
  }

  throw new Error(
    `${file} must export a class named ${name}, as in "export class ${name}".`,
  )
}

/** Any exported value counts, because a class can also come from a mixin. */
function exportedNames(program: ESTree.Program, view: boolean): string[] {
  return program.body.flatMap((node) => {
    if (node.type !== 'ExportNamedDeclaration') return []

    const { declaration, specifiers } = node

    if (
      declaration?.type === 'ClassDeclaration' ||
      (view && declaration?.type === 'FunctionDeclaration')
    ) {
      return declaration.id ? [declaration.id.name] : []
    }

    if (declaration?.type === 'VariableDeclaration') {
      return declaration.declarations.flatMap(({ id }) =>
        id.type === 'Identifier' ? [id.name] : [],
      )
    }

    return specifiers.flatMap(({ exported }) =>
      exported.type === 'Identifier' ? [exported.name] : [],
    )
  })
}
