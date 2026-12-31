import { createServer } from 'vite'
import {
  applicationPackages,
  databasePackage,
} from '../application-packages.js'
import {
  readPendingCount,
  watchMigrations,
  writePendingNotice,
} from './migrations.js'

export interface DevOptions {
  readonly port?: number | undefined
  readonly host?: string | boolean | undefined
  readonly open?: string | boolean | undefined
}

/**
 * Starts Vite's development server and reports pending local migrations. The
 * open server keeps the process running, and Cloudflare's plugin ends it on
 * Ctrl-C.
 */
export async function startDevServer(
  root: string,
  { port, host, open }: DevOptions = {},
): Promise<void> {
  const hasDatabase = applicationPackages(root).has(databasePackage)
  const pending = hasDatabase ? await readPendingCount(root) : 0

  const server = await createServer({
    root,
    server: {
      ...(port !== undefined && { port }),
      ...(host !== undefined && { host }),
      ...(open !== undefined && { open }),
    },
    plugins: hasDatabase ? [watchMigrations(root)] : [],
  })

  try {
    await server.listen()
    server.printUrls()
    writePendingNotice(pending)
  } catch (error) {
    await server.close()
    throw error
  }
}
