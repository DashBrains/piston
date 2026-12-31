import { realpathSync } from 'node:fs'
import path from 'node:path'
import { styleText } from 'node:util'
import { type Plugin, normalizePath } from 'vite'
import { migrationsDirectory } from '../migrations/directory.js'
import { pendingMigrations } from '../migrations/pending.js'

const watchDebounceMs = 100

/** Formats the pending-migration notice, or undefined when none are pending. */
function formatPendingMigrations(count: number): string | undefined {
  if (count === 0) return undefined

  const unit = count === 1 ? 'migration' : 'migrations'

  return `Database: ${count} pending ${unit}. Run piston db migrate.`
}

/** Writes the pending-migration notice to stdout when any migrations wait. */
export function writePendingNotice(count: number): void {
  const notice = formatPendingMigrations(count)

  if (notice !== undefined) {
    process.stdout.write(`${styleText('yellow', notice)}\n`)
  }
}

/** Counts pending migrations without failing the dev server if state is unreadable. */
export async function readPendingCount(root: string): Promise<number> {
  try {
    return (await pendingMigrations(root)).length
  } catch {
    return 0
  }
}

/** Reports pending migrations again when a SQL file appears. */
export function watchMigrations(root: string): Plugin {
  const folder = normalizePath(
    path.join(realpathSync(root), migrationsDirectory),
  )

  let timer: ReturnType<typeof setTimeout> | undefined

  return {
    name: 'piston:pending-migrations',
    // Vite calls this again with a new watcher when it restarts the server.
    configureServer(server) {
      server.watcher.on('add', (file) => {
        const added = normalizePath(file)

        if (path.posix.dirname(added) !== folder || !added.endsWith('.sql'))
          return

        clearTimeout(timer)

        timer = setTimeout(() => {
          void readPendingCount(root).then(writePendingNotice)
        }, watchDebounceMs)
      })
    },
  }
}
