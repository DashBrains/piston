import { randomUUID } from 'node:crypto'
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

const markersFolder = '.cloudflare/piston-dev'

interface CloseableServer {
  close: () => Promise<void>
}

/**
 * Records a running local Vite dev or preview server so CLI commands know when
 * a workerd process is using this application's local state.
 */
export function trackLocalServer(root: string, server: CloseableServer): void {
  const folder = markersDirectory(root)
  mkdirSync(folder, { recursive: true })

  const file = path.join(folder, `${process.pid}-${randomUUID()}.pid`)
  writeFileSync(file, `${process.pid}\n`)

  let removed = false

  function remove(): void {
    if (removed) return

    removed = true
    process.off('exit', remove)

    try {
      rmSync(file, { force: true })
    } catch {
      // The application folder may already be gone in a test cleanup.
    }
  }

  process.once('exit', remove)

  const close = server.close.bind(server)

  server.close = async () => {
    try {
      await close()
    } finally {
      remove()
    }
  }
}

/** The process of a local Vite dev or preview server that runs for `root`. */
export function runningLocalServer(root: string): number | undefined {
  const folder = markersDirectory(root)
  let entries: string[]

  try {
    entries = readdirSync(folder)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined

    throw error
  }

  for (const entry of entries) {
    if (!entry.endsWith('.pid')) continue

    const file = path.join(folder, entry)
    const pid = readPid(file)

    if (pid !== undefined && isProcessAlive(pid)) return pid

    rmSync(file, { force: true })
  }

  return undefined
}

function markersDirectory(root: string): string {
  return path.join(realpathSync(root), markersFolder)
}

function readPid(file: string): number | undefined {
  let text: string

  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined

    throw error
  }

  const parsed = Number.parseInt(text.trim(), 10)

  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)

    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}
