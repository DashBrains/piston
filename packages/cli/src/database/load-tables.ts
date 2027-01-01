import { type StagedClass } from '../autoload/index.js'
import { classesFile, loadedClassesFile } from '../autoload/generated-files.js'
import { readObjectClasses } from '../autoload/objects.js'
import { explainLoadError, runInNode } from '../run-in-node.js'

type Classes = Readonly<Record<string, unknown>>

export interface LoadedSchemas {
  readonly database: Record<string, unknown>
  readonly objects: Readonly<Record<string, Record<string, unknown>>>
}

export interface LoadSchemasOptions {
  readonly staged?: readonly StagedClass[] | undefined
  readonly write?: boolean | undefined
}

/**
 * Runs the application's class files in Node.js and returns the tables for D1
 * and each exported Durable Object class with `static models`. The
 * `cloudflare:*` modules exist only in a Worker, so stubs take their place.
 */
export function loadSchemas(
  root: string,
  { staged, write }: LoadSchemasOptions = {},
): Promise<LoadedSchemas> {
  return runInNode(root, { routes: false, staged, write }, async (server) => {
    const resolvedRoot = server.config.root

    const objectNames = [...readObjectClasses(resolvedRoot).keys()]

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

    const registered = objectNames.some((name) => {
      const object = classes[name]

      return (
        typeof object === 'function' &&
        Reflect.get(object, 'lookup') !== undefined
      )
    })

    if (!registered) return schema.schemasOf(classes, objectNames)

    const { RegisteredObject } = (await server.ssrLoadModule(
      '@pistonjs/objects/registry',
    )) as { RegisteredObject: unknown }

    return schema.schemasOf({ ...classes, RegisteredObject }, objectNames)
  })
}
