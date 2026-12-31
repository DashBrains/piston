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

  function onChange(event: FileEvent, changed: string): void {
    if (!matters(event, normalizePath(changed))) return

    clearTimeout(timer)

    timer = setTimeout(() => {
      server.restart().catch((error: unknown) => {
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
