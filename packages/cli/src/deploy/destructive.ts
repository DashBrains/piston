import {
  applicationPackages,
  databasePackage,
} from '../application-packages.js'
import { migrationsDirectory } from '../migrations/directory.js'
import { type SchemaRemoval } from '../migrations/unsafe-migrations.js'
import { type BuildBinding, type BuildOutput } from './build-output.js'
import { type Cf } from './cf.js'
import { type LiveWorker } from './live-worker.js'
import { planDatabaseMigrations } from './migrations.js'
import { liveObjectClasses } from './object-classes.js'
import {
  type ObjectSchemaRemoval,
  planObjectMigrations,
} from './object-migrations.js'
import { terminal } from './terminal.js'

interface CheckOptions {
  readonly cf: Cf
  readonly root: string
  readonly output: BuildOutput
  readonly live: LiveWorker | undefined
  readonly databaseId: string | undefined
  readonly allowDestructive: boolean
}

export async function checkDestructiveChanges({
  cf,
  root,
  output,
  live,
  databaseId,
  allowDestructive,
}: CheckOptions): Promise<{
  pending: readonly string[]
  objectBinding: BuildBinding | undefined
}> {
  const hasDatabase = applicationPackages(root).has(databasePackage)

  const migrations = hasDatabase
    ? await planDatabaseMigrations({
        cf,
        root,
        worker: output.worker.name,
        id: databaseId,
      })
    : undefined

  const objects = hasDatabase
    ? await planObjectMigrations(root, output, live)
    : undefined

  const deleted = liveObjectClasses(live).filter((name) => {
    const entry = output.worker.exports?.[name]

    return entry?.type === 'durable-object' && entry.state === 'deleted'
  })

  reportDestructiveChanges({
    allowDestructive,
    database: migrations?.removals ?? [],
    objects: objects?.removals ?? [],
    deleted,
  })

  return { pending: migrations?.pending ?? [], objectBinding: objects?.binding }
}

interface DestructiveChanges {
  readonly allowDestructive: boolean
  readonly database: readonly SchemaRemoval[]
  readonly objects: readonly ObjectSchemaRemoval[]
  readonly deleted: readonly string[]
}

function reportDestructiveChanges({
  allowDestructive,
  database,
  objects,
  deleted,
}: DestructiveChanges): void {
  const changes = [
    ...database.map(
      (removal) =>
        `  ${migrationsDirectory}/${removal.migration} removes ${removedName(removal)}.`,
    ),
    ...objects.map(
      (removal) =>
        `  ${removal.directory}/${removal.migration} removes ${removedName(removal)} in Durable Object class ${removal.object}.`,
    ),
    ...deleted.map(
      (name) =>
        `  Publishing deletes Durable Object class ${name} and permanently erases every instance and its data.`,
    ),
  ]

  if (changes.length === 0) return

  if (allowDestructive) {
    terminal.write(
      [
        'Proceeding with destructive changes because --allow-destructive is set.',
        ...changes,
      ].join('\n'),
    )

    return
  }

  const advice: string[] = []

  if (database.length > 0) {
    advice.push(
      'The live Worker still uses the old D1 tables and columns until the publish step.',
      'First deploy code that stops using the old table or column. Make a required column optional in that deploy if it has no default.',
      'Then deploy the drop. For a rename, add the new name and copy the data before dropping the old one.',
    )
  }

  if (objects.length > 0) {
    advice.push(
      'Durable Objects apply these migrations when they wake and cannot undo them. Other instances may still be running the old code.',
    )
  }

  throw new Error(
    [
      'Deployment stopped because it would make destructive changes.',
      ...changes,
      ...advice,
      'Pass --allow-destructive to continue.',
    ].join('\n'),
  )
}

function removedName({ table, column }: SchemaRemoval): string {
  const tableName = JSON.stringify(table)

  return column === undefined
    ? `table ${tableName}`
    : `column ${JSON.stringify(column)} from table ${tableName}`
}
