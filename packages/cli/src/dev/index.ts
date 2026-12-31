import { type ServerOptions, createServer } from 'vite'
import {
  applicationPackages,
  databasePackage,
} from '../application-packages.js'
import {
  readPendingCount,
  watchPendingMigrations,
  writePendingNotice,
} from './migrations.js'

export interface DevOptions {
  readonly port?: number | undefined
  readonly host?: string | boolean | undefined
  readonly open?: string | boolean | undefined
}

/** Starts Vite's development server and reports pending local migrations. */
export async function startDevServer(
  root: string,
  options: DevOptions = {},
): Promise<void> {
  const hasDatabase = applicationPackages(root).has(databasePackage)
  const initialPending = hasDatabase ? await readPendingCount(root) : 0

  const serverOptions: ServerOptions = {
    ...(options.port !== undefined && { port: options.port }),
    ...(options.host !== undefined && { host: options.host }),
    ...(options.open !== undefined && { open: options.open }),
  }

  const server = await createServer({
    root,
    ...(Object.keys(serverOptions).length > 0 && { server: serverOptions }),
  })

  try {
    await server.listen()
  } catch (error) {
    await server.close()
    throw error
  }

  server.printUrls()
  writePendingNotice(initialPending)

  const stopWatcher = hasDatabase
    ? watchPendingMigrations(root, server)
    : async () => {}

  await new Promise<void>((resolve) => {
    let closing: Promise<void> | undefined

    const shutdown = (): void => {
      if (closing !== undefined) return

      closing = (async () => {
        process.off('SIGINT', shutdown)
        process.off('SIGTERM', shutdown)
        await Promise.allSettled([stopWatcher(), server.close()])
        resolve()
      })()
    }

    process.on('SIGINT', shutdown)
    process.on('SIGTERM', shutdown)
  })
}
