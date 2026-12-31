import { type FormatRoutesOptions, formatRoutes } from './format.js'
import { loadRoutes } from './load.js'

export { formatRoutes } from './format.js'
export { loadRoutes } from './load.js'

/** Loads and prints the application's routes. */
export async function listRoutes(
  root: string,
  options: FormatRoutesOptions,
): Promise<void> {
  const entries = await redirectStdoutToStderr(() => loadRoutes(root))
  process.stdout.write(formatRoutes(entries, options))
}

async function redirectStdoutToStderr<T>(task: () => Promise<T>): Promise<T> {
  const originalWrite = process.stdout.write

  process.stdout.write = ((
    chunk: string | Uint8Array,
    encodingOrCallback?: BufferEncoding | ((error?: Error | null) => void),
    callback?: (error?: Error | null) => void,
  ): boolean => {
    if (typeof encodingOrCallback === 'function') {
      return process.stderr.write(chunk, encodingOrCallback)
    }

    return process.stderr.write(chunk, encodingOrCallback, callback)
  }) as typeof process.stdout.write

  try {
    return await task()
  } finally {
    process.stdout.write = originalWrite
  }
}
