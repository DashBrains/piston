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
export function objectTarget(className: string, file: string): MigrationTarget {
  const directory = `${objectsMigrationsDirectory}/${path.posix.basename(file, '.ts')}`

  return {
    directory,
    schemaFile: `${directory}/schema.json`,
    object: className,
  }
}
