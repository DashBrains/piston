import { type Dirent, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import type * as Sqlite from 'node:sqlite'

const inUse =
  'Local Durable Objects are in use. Stop piston dev and every other local server or command of this application, then run piston db reset again.'

/**
 * Deletes what the local Durable Objects of this Worker stored, and returns
 * whether there were any. It stops before deleting when a process uses them.
 */
export async function clearDurableObjects(
  stateFolder: string,
  workerName: string,
): Promise<boolean> {
  const folders = objectFolders(path.join(stateFolder, 'do'), workerName)

  if (folders.length === 0) return false

  const databases = folders.flatMap((folder) =>
    readdirSync(folder)
      .filter((file) => file.endsWith('.sqlite'))
      .map((file) => path.join(folder, file)),
  )

  await requireUnused(databases)

  for (const folder of folders) rmSync(folder, { recursive: true })

  return true
}

/**
 * Miniflare names a folder `<worker>-<Class>`. A class name has no hyphen, so
 * `app-admin-Store` belongs to the Worker `app-admin` and not to `app`.
 */
function objectFolders(parent: string, workerName: string): string[] {
  const prefix = `${workerName}-`

  return readFolder(parent)
    .filter(
      (entry) =>
        entry.isDirectory() &&
        entry.name.startsWith(prefix) &&
        !entry.name.slice(prefix.length).includes('-'),
    )
    .map((entry) => path.join(parent, entry.name))
}

function readFolder(folder: string): Dirent[] {
  try {
    return readdirSync(folder, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []

    throw error
  }
}

/**
 * SQLite leaves WAL mode only for the last connection. workerd keeps each
 * class's `metadata.sqlite` open from start to stop, so this finds any running
 * server, also an idle one, and a crashed one leaves nothing behind.
 */
async function requireUnused(databases: readonly string[]): Promise<void> {
  const { DatabaseSync } = await importSqlite()

  for (const file of databases) {
    const database = new DatabaseSync(file, { timeout: 0 })

    try {
      database.exec('PRAGMA journal_mode = DELETE')
    } catch (cause) {
      if (isBusy(cause)) throw new Error(inUse, { cause })

      throw cause
    } finally {
      database.close()
    }
  }
}

function isBusy(error: unknown): boolean {
  const busy = 5

  return error instanceof Error && 'errcode' in error && error.errcode === busy
}

/** Node.js 24 prints a warning when it loads its SQLite module. */
async function importSqlite(): Promise<typeof Sqlite> {
  const { emitWarning } = process
  process.emitWarning = () => {}

  try {
    return await import('node:sqlite')
  } finally {
    process.emitWarning = emitWarning
  }
}
