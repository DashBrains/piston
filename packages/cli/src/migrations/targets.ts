import { existsSync } from 'node:fs'
import path from 'node:path'
import { readObjectClasses } from '../autoload/objects.js'
import { loadSchemas } from '../database/load-tables.js'
import {
  type MigrationTarget,
  databaseTarget,
  objectTarget,
  requireKnownObjectFolders,
} from './directory.js'

export interface LoadedTarget {
  readonly target: MigrationTarget
  readonly tables: Readonly<Record<string, unknown>>
}

/** Loads the tables for D1 and each Durable Object that owns or owned models. */
export async function loadMigrationTargets(
  root: string,
  { write = true }: { readonly write?: boolean } = {},
): Promise<LoadedTarget[]> {
  const objectClasses = readObjectClasses(root)
  requireKnownObjectFolders(root, objectClasses.values())
  const schemas = await loadSchemas(root, { write })

  const objects: LoadedTarget[] = [...objectClasses]
    .map(([name, file]) => ({
      target: objectTarget(name, file),
      tables: schemas.objects[name] ?? {},
    }))
    // Without its last model, a class still has tables to remove.
    .filter(
      ({ target }) =>
        Object.hasOwn(schemas.objects, target.object) ||
        existsSync(path.join(root, target.schemaFile)),
    )

  return [{ target: databaseTarget, tables: schemas.database }, ...objects]
}
