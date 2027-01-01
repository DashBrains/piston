import { type ViteDevServer, normalizePath } from 'vite'

type FileEvent = 'add' | 'change' | 'unlink'

// An editor can write a file in several steps.
const settleMilliseconds = 100

/**
 * Starts the server again for a file that decides how the Worker starts. A
 * `check` that rejects keeps the running server and reports the mistake.
 */
export function restartOnChange(
  server: ViteDevServer,
  matters: (event: FileEvent, file: string) => boolean,
  check?: () => Promise<unknown>,
): void {
  let timer: NodeJS.Timeout | undefined
  let failed = false

  // Vite logs a failed restart, keeps this server and does not reject.
  async function restart(): Promise<void> {
    const { config } = server

    try {
      await check?.()
    } catch (error) {
      failed = true
      throw error
    }

    await server.restart()
    failed = server.config === config
  }

  function onChange(event: FileEvent, changed: string): void {
    const file = normalizePath(changed)

    // After a failure, the mistake can be in any file that is imported now.
    if (!matters(event, file) && !(failed && file.endsWith('.ts'))) return

    clearTimeout(timer)

    timer = setTimeout(() => {
      restart().catch((error: unknown) => {
        server.config.logger.error(describe(error))
      })
    }, settleMilliseconds)
  }

  for (const event of ['add', 'change', 'unlink'] as const) {
    server.watcher.on(event, (file) => onChange(event, file))
  }

  const close = server.close.bind(server)

  server.close = () => {
    clearTimeout(timer)

    return close()
  }
}

// Node puts the file and line of a syntax error only at the top of the stack.
function describe(error: unknown): string {
  return error instanceof Error && error.stack !== undefined
    ? error.stack.replace(/\n {4}at [\s\S]*$/, '')
    : String(error)
}
