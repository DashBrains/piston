const packageManagers = ['npm', 'pnpm', 'yarn', 'bun'] as const

export type PackageManager = (typeof packageManagers)[number]

/** Reads the package manager from npm_config_user_agent, defaulting to npm. */
export function detectPackageManager(
  userAgent: string | undefined,
): PackageManager {
  const token = userAgent?.trim().split(/\s+/, 1)[0]?.split('/', 1)[0]

  if (token !== undefined && isPackageManager(token)) return token

  return 'npm'
}

export function parsePackageManager(value: string): PackageManager {
  const normalized = value.trim().toLowerCase()

  if (isPackageManager(normalized)) return normalized

  throw new Error(
    `Unknown package manager "${value}". Choose one of: ${packageManagers.join(', ')}.`,
  )
}

export function installArgs(): readonly string[] {
  return ['install']
}

export function installCommand(pm: PackageManager): string {
  return `${pm} install`
}

export function scriptCommand(pm: PackageManager, script: string): string {
  if (pm === 'pnpm' || pm === 'yarn') return `${pm} ${script}`
  if (pm === 'npm' && script === 'test') return 'npm test'

  return `${pm} run ${script}`
}

function isPackageManager(value: string): value is PackageManager {
  return (packageManagers as readonly string[]).includes(value)
}
