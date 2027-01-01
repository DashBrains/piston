export const cloudflareConfigFile = 'cloudflare.config.ts'

/** What every Piston Worker runs with. A release of Piston moves the date. */
export const workerSettings = {
  compatibilityDate: '2026-12-16',
  compatibilityFlags: ['nodejs_compat'],
}

const unnamedModes = ['production', 'development', 'test']

/** Gives each environment a Worker, and resource names, of its own. */
export function workerNameForMode(name: string, mode: string): string {
  return unnamedModes.includes(mode) || name.endsWith(`-${mode}`)
    ? name
    : `${name}-${mode}`
}
