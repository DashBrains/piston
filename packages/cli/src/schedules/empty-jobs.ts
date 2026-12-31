import MagicString, { type SourceMap } from 'magic-string'
import { type ESTree, type Plugin, parseSync } from 'vite'
import { jobsPackage } from '../application-packages.js'
import { type AppClasses } from '../autoload/app-classes.js'
import { findUsedNames } from '../autoload/used-names.js'

export const scheduleFile = 'config/schedule.ts'
export const schedulePackage = '@pistonjs/jobs/schedule'
const jobPrefix = '\0piston-job:'

/**
 * Makes each class from `app/` an empty class with the same name, so the
 * schedule file runs without loading any application code.
 */
export function emptyJobs(root: string, classes: AppClasses): Plugin {
  const names = new Map(
    [...classes].map(([name, file]) => [`${root}/${file}`, name]),
  )

  function addImports(
    code: string,
    program: ESTree.Program,
  ): { code: string; map: SourceMap } {
    const { whileLoading, insideFunctions } = findUsedNames(program, [
      'schedule',
      ...classes.keys(),
    ])

    const imports = [...new Set([...whileLoading, ...insideFunctions])].map(
      (name) => {
        const from =
          name === 'schedule' ? schedulePackage : `/${classes.get(name)}`

        return `import { ${name} } from ${JSON.stringify(from)};`
      },
    )

    const output = new MagicString(code).prepend(imports.join(' '))

    return {
      code: output.toString(),
      map: output.generateMap({ hires: true }),
    }
  }

  return {
    name: 'piston:empty-jobs',
    enforce: 'pre',
    async resolveId(id, importer) {
      const resolved = await this.resolve(id, importer, { skipSelf: true })
      const name = resolved === null ? undefined : names.get(resolved.id)

      return name === undefined ? resolved : jobPrefix + name
    },
    load(id) {
      if (id.startsWith(jobPrefix)) {
        return `export class ${id.slice(jobPrefix.length)} {}`
      }
    },
    async transform(code, id) {
      if (!id.startsWith(`${root}/`) || !/\.tsx?$/.test(id)) return

      const file = id.slice(root.length + 1)
      const { program, errors } = parseSync(file, code)

      // Vite reports a syntax error with its place.
      if (errors.length > 0) return

      for (const node of program.body) {
        if (node.type !== 'ImportDeclaration' || node.importKind === 'type') {
          continue
        }

        const from = node.source.value
        const target = await this.resolve(from, id)

        const only =
          from === jobsPackage ? 'schedule' : names.get(target?.id ?? '')

        if (only !== undefined) requireOnly(node, only, file)
      }

      return file.startsWith('config/') ? addImports(code, program) : undefined
    },
  }
}

/** Vite gives a missing export the value undefined instead of failing. */
function requireOnly(
  node: ESTree.ImportDeclaration,
  name: string,
  file: string,
): void {
  const other = node.specifiers.some(
    (specifier) =>
      specifier.type !== 'ImportSpecifier' ||
      (specifier.importKind !== 'type' &&
        (specifier.imported.type !== 'Identifier' ||
          specifier.imported.name !== name)),
  )

  if (other) {
    throw new Error(
      `${file}: Import only { ${name} } from ${node.source.value}. The build runs config/schedule.ts without the code in app/, so keep shared values in another folder.`,
    )
  }
}
