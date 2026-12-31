import { applicationPackages } from '../application-packages.js'
import { findAppClasses } from '../autoload/app-classes.js'
import { type StagedClass } from '../autoload/index.js'
import { classesFile, loadedClassesFile } from '../autoload/generated-files.js'
import { findObjectClasses } from '../autoload/objects.js'
import { explainLoadError, runInNode } from '../run-in-node.js'

type Classes = Readonly<Record<string, unknown>>

export interface LoadedSchemas {
  readonly database: Record<string, unknown>
  readonly objects: Readonly<Record<string, Record<string, unknown>>>
}

/**
 * Runs the application's class files in Node.js and returns the tables for D1
 * and each exported Durable Object class with `static models`. The
 * `cloudflare:*` modules exist only in a Worker, so stubs take their place.
 */
export function loadSchemas(
  root: string,
  staged?: StagedClass,
): Promise<LoadedSchemas> {
  return runInNode(root, { routes: false, staged }, async (server) => {
    const resolvedRoot = server.config.root

    const objectNames = [
      ...findObjectClasses(
        resolvedRoot,
        findAppClasses(resolvedRoot),
        applicationPackages(resolvedRoot),
      ).keys(),
    ]

    try {
      await server.ssrLoadModule(`/${classesFile}`, { fixStacktrace: true })
    } catch (cause) {
      throw new Error(explainLoadError(cause, resolvedRoot), { cause })
    }

    const classes: Classes = await server.ssrLoadModule(`/${loadedClassesFile}`)

    const schema = (await server.ssrLoadModule(
      '@pistonjs/database/schema',
    )) as {
      schemasOf: (
        classes: Classes,
        objectNames: readonly string[],
      ) => LoadedSchemas
    }

    return schema.schemasOf(classes, objectNames)
  })
}
