import { type StagedClass } from '../autoload/index.js'
import { classesFile, loadedClassesFile } from '../autoload/generated-files.js'
import { explainLoadError, runInNode } from '../run-in-node.js'

type Classes = Readonly<Record<string, unknown>>

/**
 * Runs the application's class files in Node.js and returns their tables.
 * The `cloudflare:*` modules exist only in a Worker, so stubs take their place.
 */
export function loadTables(
  root: string,
  staged?: StagedClass,
): Promise<Record<string, unknown>> {
  return runInNode(root, { routes: false, staged }, async (server) => {
    try {
      await server.ssrLoadModule(`/${classesFile}`, { fixStacktrace: true })
    } catch (cause) {
      throw new Error(explainLoadError(cause, server.config.root), { cause })
    }

    const classes: Classes = await server.ssrLoadModule(`/${loadedClassesFile}`)

    const schema = (await server.ssrLoadModule(
      '@pistonjs/database/schema',
    )) as {
      tablesOf: (classes: Classes) => Record<string, unknown>
    }

    return schema.tablesOf(classes)
  })
}
