import { snakeCase } from '@pistonjs/core/names'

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

export function objectTarget(className: string): MigrationTarget {
  const directory = `${objectsMigrationsDirectory}/${snakeCase(className)}`

  return {
    directory,
    schemaFile: `${directory}/schema.json`,
    object: className,
  }
}
