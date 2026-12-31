import { type FormatRoutesOptions, formatRoutes } from './format.js'
import { loadRoutes } from './load.js'

export { formatRoutes } from './format.js'
export { loadRoutes } from './load.js'

/** Loads and prints the application's routes. */
export async function listRoutes(
  root: string,
  options: FormatRoutesOptions,
): Promise<void> {
  const entries = await loadRoutes(root)
  process.stdout.write(formatRoutes(entries, options))
}
