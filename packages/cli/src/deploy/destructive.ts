import {
  applicationPackages,
  databasePackage,
} from '../application-packages.js'
import { type BuildBinding, type BuildOutput } from './build-output.js'
import { type Cf } from './cf.js'
import { type LiveWorker } from './live-worker.js'
import { planDatabaseMigrations } from './migrations.js'
import { currentClass, liveObjectClasses } from './object-classes.js'
import { planObjectMigrations } from './object-migrations.js'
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

  const deleted = liveObjectClasses(live).filter(
    (name) =>
      output.worker.exports?.[currentClass(output, name)]?.state === 'deleted',
  )

  reportDestructiveChanges({
    allowDestructive,
    database: migrations?.changes ?? [],
    objects: objects?.changes ?? [],
    deleted,
  })

  return { pending: migrations?.pending ?? [], objectBinding: objects?.binding }
}

interface DestructiveChanges {
  readonly allowDestructive: boolean
  readonly database: readonly string[]
  readonly objects?: readonly string[]
  readonly deleted?: readonly string[]
}

export function reportDestructiveChanges({
  allowDestructive,
  database,
  objects = [],
  deleted = [],
}: DestructiveChanges): void {
  const changes = [
    ...database,
    ...objects,
    ...deleted.map(
      (name) =>
        `Publishing deletes Durable Object class ${name} and permanently erases every instance and its data.`,
    ),
  ].map((change) => `  ${change}`)

  if (changes.length === 0) return

  if (allowDestructive) {
    terminal.write(
      ['Continuing because --allow-destructive is set.', ...changes].join('\n'),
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
      'Stopped because these changes can lose data or break the live code.',
      ...changes,
      ...advice,
      'Pass --allow-destructive to continue.',
    ].join('\n'),
  )
}
