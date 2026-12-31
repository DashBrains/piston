import { mkdir, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { migrationsDirectory } from '../migrations/directory.js'

interface Options {
  readonly name: string | undefined
  readonly empty: boolean
}

/** Writes a migration, blank or with the SQL for what changed in the models. */
export async function generateMigration(
  root: string,
  { name, empty }: Options,
): Promise<void> {
  requireSafeName(name)

  if (empty) {
    if (name === undefined) {
      throw new Error('db/migrate: Give the empty migration a name.')
    }

    await writeMigration(root, name, '')

    return
  }

  const { loadTables } = await import('../database/load-tables.js')
  const { schemaChanges } = await import('../migrations/schema.js')
  const { schemaFile } = await import('../migrations/snapshot.js')
  const { askRename } = await import('./ask-rename.js')
  const changes = await schemaChanges(root, await loadTables(root), askRename)

  if (changes.sql.length === 0) {
    process.stdout.write('No schema changes.\n')

    return
  }

  await writeMigration(
    root,
    name ?? changes.name,
    `${changes.sql.join('\n--> statement-breakpoint\n')}\n`,
  )

  await writeFile(
    path.join(root, schemaFile),
    `${JSON.stringify(changes.snapshot, null, 2)}\n`,
  )

  for (const part of changes.deleted) {
    process.stdout.write(`It deletes the ${part} with its data.\n`)
  }
}

/** The name becomes part of a path, so it cannot hold a slash or a dot. */
function requireSafeName(name: string | undefined): void {
  if (name === undefined || /^[a-z0-9][a-z0-9_-]*$/i.test(name)) return

  throw new Error(
    'db/migrate: Use letters, numbers, underscores or hyphens in a migration name. Start with a letter or number.',
  )
}

async function writeMigration(
  root: string,
  name: string,
  sql: string,
): Promise<void> {
  const directory = path.join(root, migrationsDirectory)
  await mkdir(directory, { recursive: true })
  const file = `${await nextVersion(directory)}_${name}.sql`
  await writeFile(path.join(directory, file), sql, { flag: 'wx' })
  process.stdout.write(`Wrote ${migrationsDirectory}/${file}\n`)
}

/**
 * Migrations run in the order of their names. A colleague's clock can be ahead,
 * so the time alone does not put a new file last.
 */
async function nextVersion(directory: string): Promise<string> {
  const time = new Date().toISOString().slice(0, 19).replace(/\D/g, '')

  const versions = (await readdir(directory)).map((file) =>
    Number(/^\d{14}(?=_)/.exec(file)?.[0] ?? 0),
  )

  return String(Math.max(Number(time), ...versions.map((last) => last + 1)))
}
