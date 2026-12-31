import { realpathSync } from 'node:fs'
import path from 'node:path'
import { styleText } from 'node:util'
import { type ViteDevServer, normalizePath } from 'vite'
import { migrationsDirectory } from '../migrations/directory.js'
import { pendingMigrations } from '../migrations/pending.js'

const watchDebounceMs = 100

/** Formats the pending-migration notice, or undefined when none are pending. */
export function formatPendingMigrations(count: number): string | undefined {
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

/** Watches `db/migrate/` for new SQL files and reports pending migrations. */
export function watchPendingMigrations(
  root: string,
  server: ViteDevServer,
): () => Promise<void> {
  const prefix = `${normalizePath(path.join(realpathSync(root), migrationsDirectory))}/`
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let inFlight: Promise<void> | undefined
  let queued = false

  function runCheck(): void {
    if (stopped) return

    if (inFlight !== undefined) {
      queued = true

      return
    }

    inFlight = readPendingCount(root)
      .then((count) => {
        if (!stopped) writePendingNotice(count)
      })
      .finally(() => {
        inFlight = undefined

        if (queued && !stopped) {
          queued = false
          runCheck()
        }
      })
  }

  function onAdd(file: string): void {
    if (stopped) return

    const normalized = normalizePath(file)

    if (!normalized.startsWith(prefix) || !normalized.endsWith('.sql')) return

    if (timer !== undefined) clearTimeout(timer)

    timer = setTimeout(runCheck, watchDebounceMs)
  }

  server.watcher.on('add', onAdd)

  return async () => {
    stopped = true

    if (timer !== undefined) clearTimeout(timer)

    server.watcher.off('add', onAdd)
    await inFlight
  }
}
