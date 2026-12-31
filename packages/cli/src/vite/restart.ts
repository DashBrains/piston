import { type ViteDevServer, normalizePath } from 'vite'

type FileEvent = 'add' | 'change' | 'unlink'

// An editor can write a file in several steps.
const settleMilliseconds = 100

/** Starts the server again for a file that decides the Worker's triggers. */
export function restartOnChange(
  server: ViteDevServer,
  matters: (event: FileEvent, file: string) => boolean,
): void {
  let timer: NodeJS.Timeout | undefined
  let failed = false

  // Vite logs a failed restart, keeps this server and does not reject.
  async function restart(): Promise<void> {
    const { config } = server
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
        server.config.logger.error(String(error))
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
