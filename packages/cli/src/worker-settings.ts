export const cloudflareConfigFile = 'cloudflare.config.ts'

/** What every Piston Worker runs with. A release of Piston moves the date. */
export const workerSettings = {
  compatibilityDate: '2026-12-16',
  compatibilityFlags: ['nodejs_compat'],
}
