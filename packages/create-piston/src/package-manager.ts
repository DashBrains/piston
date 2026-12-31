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

/** Quotes a path when printing shell commands if it contains spaces or shell characters. */
export function quoteShellPath(value: string): string {
  const safePattern =
    process.platform === 'win32'
      ? /^[a-zA-Z0-9._/@:+\\-]+$/
      : /^[a-zA-Z0-9._/@:+-]+$/

  if (safePattern.test(value)) return value

  return `"${value.replace(/(["\\$`])/g, '\\$1')}"`
}

export function resumeInstallCommand(
  displayDir: string,
  pm: PackageManager,
): string {
  const command = installCommand(pm)

  if (displayDir === '.') return command

  return `cd ${quoteShellPath(displayDir)} && ${command}`
}

function isPackageManager(value: string): value is PackageManager {
  return (packageManagers as readonly string[]).includes(value)
}
