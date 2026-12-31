import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { type StagedClass } from '../autoload/index.js'
import { migrationsDirectory } from './directory.js'

interface Options {
  readonly name: string | undefined
  readonly empty: boolean
}

interface MigrationPlan {
  readonly migration: { readonly path: string; readonly content: string }
  readonly schema: {
    readonly path: string
    readonly content: string
    readonly previous: string | undefined
  }
  readonly deleted: readonly string[]
}

/** Writes a migration, blank or with the SQL for what changed in the models. */
export async function writeChanges(
  root: string,
  { name, empty }: Options,
): Promise<void> {
  requireSafeName(name)

  if (empty) {
    if (name === undefined) {
      throw new Error('db/migrate: Give the empty migration a name.')
    }

    await writeMigration(root, await migrationFile(root, name, ''))

    return
  }

  const plan = await planMigration(root, { name })

  if (plan === undefined) {
    process.stdout.write('No schema changes.\n')

    return
  }

  await writeMigration(root, plan.migration)
  await writeFile(path.join(root, plan.schema.path), plan.schema.content)

  for (const part of plan.deleted) {
    process.stdout.write(`It deletes the ${part} with its data.\n`)
  }
}

/** Rehearses the schema changes and returns the files without writing them. */
export async function planMigration(
  root: string,
  { name, staged }: { name?: string | undefined; staged?: StagedClass },
): Promise<MigrationPlan | undefined> {
  const { loadTables } = await import('../database/load-tables.js')
  const { schemaChanges } = await import('./schema.js')
  const { schemaFile } = await import('./snapshot.js')
  const { askRename } = await import('./ask-rename.js')
  const previous = await readIfPresent(path.join(root, schemaFile))

  const changes = await schemaChanges(
    root,
    await loadTables(root, staged),
    staged === undefined ? askRename : requireSeparateRename,
  )

  if (changes.sql.length === 0) return undefined

  return {
    migration: await migrationFile(
      root,
      name ?? changes.name,
      `${changes.sql.join('\n--> statement-breakpoint\n')}\n`,
    ),
    schema: {
      path: schemaFile,
      content: `${JSON.stringify(changes.snapshot, null, 2)}\n`,
      previous,
    },
    deleted: changes.deleted,
  }
}

function requireSeparateRename(): never {
  throw new Error(
    'Confirm the schema change with piston generate migration. To write the model files first, use --no-migration.',
  )
}

/** The name becomes part of a path, so it cannot hold a slash or a dot. */
function requireSafeName(name: string | undefined): void {
  if (name === undefined || /^[a-z0-9][a-z0-9_-]*$/i.test(name)) return

  throw new Error(
    'db/migrate: Use letters, numbers, underscores or hyphens in a migration name. Start with a letter or number.',
  )
}

async function migrationFile(
  root: string,
  name: string,
  content: string,
): Promise<MigrationPlan['migration']> {
  const directory = path.join(root, migrationsDirectory)
  const file = `${await nextVersion(directory)}_${name}.sql`

  return { path: `${migrationsDirectory}/${file}`, content }
}

async function writeMigration(
  root: string,
  file: MigrationPlan['migration'],
): Promise<void> {
  await mkdir(path.join(root, migrationsDirectory), { recursive: true })
  await writeFile(path.join(root, file.path), file.content, { flag: 'wx' })
  process.stdout.write(`Wrote ${file.path}\n`)
}

async function readIfPresent(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined

    throw error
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
