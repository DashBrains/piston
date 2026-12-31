import { readdirSync, statSync } from 'node:fs'
import path from 'node:path'

export const migrationsDirectory = 'db/migrate'
export const objectsMigrationsDirectory = 'db/objects'
export const schemaFile = 'db/schema.json'

/** Where one database's migrations and Drizzle Kit snapshot live. */
export interface MigrationTarget {
  readonly directory: string
  readonly schemaFile: string
  /** The Durable Object class that owns this database, if not D1. */
  readonly object?: string | undefined
}

export const databaseTarget: MigrationTarget = {
  directory: migrationsDirectory,
  schemaFile,
}

/**
 * The folder has the name of the class's file. Two class names can become the
 * same snake case name, such as `ABC` in `a_b_c.ts` and `Abc` in `abc.ts`.
 */
export function objectTarget(
  className: string,
  file: string,
): MigrationTarget & { readonly object: string } {
  const directory = `${objectsMigrationsDirectory}/${path.posix.basename(file, '.ts')}`

  return {
    directory,
    schemaFile: `${directory}/schema.json`,
    object: className,
  }
}

/** Stops when a renamed or deleted class would leave its migrations behind. */
export function requireKnownObjectFolders(
  root: string,
  files: Iterable<string>,
): void {
  const directory = path.join(root, objectsMigrationsDirectory)

  if (statSync(directory, { throwIfNoEntry: false }) === undefined) return

  const known = new Set(
    [...files].map((file) => path.posix.basename(file, '.ts')),
  )

  const folder = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !known.has(entry.name))
    .map(({ name }) => name)
    .sort()[0]

  if (folder === undefined) return

  throw new Error(
    `${objectsMigrationsDirectory}/${folder}: No Durable Object class uses this folder. If you renamed the class, rename this folder to match its file. If you deleted the class, delete this folder.`,
  )
}
