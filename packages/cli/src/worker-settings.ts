export const cloudflareConfigFile = 'cloudflare.config.ts'

/** What every Piston Worker runs with. A release of Piston moves the date. */
export const workerSettings = {
  compatibilityDate: '2026-12-16',
  compatibilityFlags: ['nodejs_compat'],
}

const unnamedModes = ['production', 'development', 'test']

/**
 * Gives each environment a Worker, and resource names, of its own. A name that
 * is not `configured` is the same in every mode, so it always needs the suffix.
 */
export function workerNameForMode(
  name: string,
  mode: string,
  configured: boolean,
): string {
  return unnamedModes.includes(mode) ||
    (configured && name.endsWith(`-${mode}`))
    ? name
    : `${name}-${mode}`
}
