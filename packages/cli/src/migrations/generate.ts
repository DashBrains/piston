import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { type StagedClass } from '../autoload/index.js'
import { type FileWrite, readTarget, writeFiles } from '../file-writes.js'
import {
  type MigrationTarget,
  databaseTarget,
  objectTarget,
  objectsMigrationsDirectory,
} from './directory.js'
import { type AskRename } from './renames.js'

interface Options {
  readonly name: string | undefined
  readonly empty: boolean
  readonly object?: string | undefined
}

interface MigrationPlan {
  readonly migration: FileWrite
  readonly schema: FileWrite
  readonly deleted: readonly string[]
}

/** Writes migrations, blank or with the SQL for what changed in the models. */
export async function writeChanges(
  root: string,
  { name, empty, object }: Options,
): Promise<void> {
  if (object !== undefined && !empty) {
    throw new Error('--object works only with --empty.')
  }

  if (empty) {
    const target =
      object === undefined
        ? databaseTarget
        : await resolveObjectTarget(root, object)

    requireSafeName(name, target.directory)

    if (name === undefined) {
      throw new Error(`${target.directory}: Give the empty migration a name.`)
    }

    const file = await migrationFile(root, target.directory, name, '')
    await writeFiles(root, [file])
    process.stdout.write(`Wrote ${file.path}\n`)

    return
  }

  requireSafeName(name, databaseTarget.directory)

  const { loadSchemas } = await import('../database/load-tables.js')
  const { askRename } = await import('./ask-rename.js')
  const schemas = await loadSchemas(root)
  const objectNames = Object.keys(schemas.objects).sort()

  await requireKnownObjectFolders(root, objectNames)

  const targets: {
    readonly target: MigrationTarget
    readonly tables: Readonly<Record<string, unknown>>
  }[] = [
    { target: databaseTarget, tables: schemas.database },
    ...objectNames.map((className) => ({
      target: objectTarget(className),
      tables: schemas.objects[className] ?? {},
    })),
  ]

  const plans: MigrationPlan[] = []

  for (const { target, tables } of targets) {
    const plan = await planTarget(root, target, tables, name, askRename)

    if (plan !== undefined) plans.push(plan)
  }

  if (plans.length === 0) {
    process.stdout.write('No schema changes.\n')

    return
  }

  await writeFiles(
    root,
    plans.flatMap((plan) => [plan.migration, plan.schema]),
  )

  for (const plan of plans) {
    process.stdout.write(`Wrote ${plan.migration.path}\n`)

    for (const part of plan.deleted) {
      process.stdout.write(`It deletes the ${part} with its data.\n`)
    }
  }
}

/** Rehearses D1 schema changes for a model generator without writing files. */
export async function planMigration(
  root: string,
  { name, staged }: { name?: string | undefined; staged?: StagedClass },
): Promise<MigrationPlan | undefined> {
  const { loadSchemas } = await import('../database/load-tables.js')
  const { askRename } = await import('./ask-rename.js')
  const { database } = await loadSchemas(root, staged)

  return planTarget(
    root,
    databaseTarget,
    database,
    name,
    staged === undefined ? askRename : requireSeparateRename,
  )
}

async function planTarget(
  root: string,
  target: MigrationTarget,
  tables: Readonly<Record<string, unknown>>,
  name: string | undefined,
  ask: AskRename,
): Promise<MigrationPlan | undefined> {
  const { schemaChanges } = await import('./schema.js')
  const previous = await readTarget(root, target.schemaFile)
  const changes = await schemaChanges(root, tables, ask, target)

  if (changes.sql.length === 0) return undefined

  return {
    migration: await migrationFile(
      root,
      target.directory,
      name ?? changes.name,
      `${changes.sql.join('\n--> statement-breakpoint\n')}\n`,
    ),
    schema: {
      path: target.schemaFile,
      content: `${JSON.stringify(changes.snapshot, null, 2)}\n`,
      previous,
    },
    deleted: changes.deleted,
  }
}

async function resolveObjectTarget(
  root: string,
  object: string,
): Promise<MigrationTarget> {
  const { applicationPackages } = await import('../application-packages.js')
  const { findAppClasses } = await import('../autoload/app-classes.js')
  const { findObjectClasses } = await import('../autoload/objects.js')
  const { loadSchemas } = await import('../database/load-tables.js')

  const objectClasses = findObjectClasses(
    root,
    findAppClasses(root),
    applicationPackages(root),
  )

  if (!objectClasses.has(object)) {
    throw new Error(
      `${object}: No Durable Object class named ${object} exists in app/objects/.`,
    )
  }

  const schemas = await loadSchemas(root)

  if (!Object.hasOwn(schemas.objects, object)) {
    throw new Error(
      `${object}: Add models to static models on ${object} before creating a migration for it.`,
    )
  }

  return objectTarget(object)
}

async function requireKnownObjectFolders(
  root: string,
  objectNames: readonly string[],
): Promise<void> {
  let entries

  try {
    entries = await readdir(path.join(root, objectsMigrationsDirectory), {
      withFileTypes: true,
    })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return

    throw error
  }

  const expected = new Set(
    objectNames.map((name) =>
      path.posix.basename(objectTarget(name).directory),
    ),
  )

  const folder = entries
    .filter((entry) => entry.isDirectory() && !expected.has(entry.name))
    .map((entry) => entry.name)
    .sort()[0]

  if (folder === undefined) return

  throw new Error(
    `${objectsMigrationsDirectory}/${folder}: No Durable Object class with static models uses this folder. If you renamed the class, rename this folder to match it. If you removed the class or its models, delete this folder.`,
  )
}

function requireSeparateRename(): never {
  throw new Error(
    'Confirm the schema change with piston generate migration. To write the model files first, use --no-migration.',
  )
}

/** The name becomes part of a path, so it cannot hold a slash or a dot. */
function requireSafeName(name: string | undefined, directory: string): void {
  if (name === undefined || /^[a-z0-9][a-z0-9_-]*$/i.test(name)) return

  throw new Error(
    `${directory}: Use letters, numbers, underscores or hyphens in a migration name. Start with a letter or number.`,
  )
}

async function migrationFile(
  root: string,
  directory: string,
  name: string,
  content: string,
): Promise<MigrationPlan['migration']> {
  const folder = path.join(root, directory)
  const file = `${await nextVersion(folder)}_${name}.sql`

  return {
    path: `${directory}/${file}`,
    content,
    previous: undefined,
  }
}

/** Migrations run in the order of their names. A colleague's clock can be ahead,
 * so the time alone does not put a new file last.
 */
async function nextVersion(directory: string): Promise<string> {
  const time = new Date().toISOString().slice(0, 19).replace(/\D/g, '')
  let files: string[]

  try {
    files = await readdir(directory)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error

    files = []
  }

  const versions = files.map((file) =>
    Number(/^\d{14}(?=_)/.exec(file)?.[0] ?? 0),
  )

  return String(Math.max(Number(time), ...versions.map((last) => last + 1)))
}
