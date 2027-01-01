import path from 'node:path'

const reservedNames = new Set(['node_modules', 'favicon.ico'])
const maxNameLength = 214
const maxWorkerNameLength = 63
const segmentPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/

export interface TargetApplication {
  readonly targetDir: string
  readonly displayDir: string
  readonly packageName: string
  readonly workerName: string
}

/** Validates a directory argument and derives valid npm package and Worker names. */
export function resolveTarget(input: string, cwd: string): TargetApplication {
  const trimmed = input.trim()

  if (trimmed.length === 0) {
    throw new Error(
      'Application directory cannot be empty. Pass a directory name, such as "my-app".',
    )
  }

  if (hasControlCharacters(trimmed)) {
    throw new Error(
      `Invalid application directory "${input}". Remove control characters and pass a valid directory name, such as "my-app".`,
    )
  }

  const normalized = trimmed.replace(/[\\/]+$/, '') || trimmed

  if (normalized === '..') {
    throw new Error(
      'Cannot create an application in "..". Pass a directory name, such as "my-app".',
    )
  }

  const targetDir = path.resolve(cwd, trimmed)
  const displayDir = formatDisplayDir(cwd, targetDir)
  const packageName = derivePackageName(normalized, targetDir)
  const workerName = deriveWorkerName(packageName)

  return { targetDir, displayDir, packageName, workerName }
}

/** Derives a valid Cloudflare Worker name from a package name. */
export function deriveWorkerName(packageName: string): string {
  return packageName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxWorkerNameLength)
    .replace(/-+$/, '')
}

function derivePackageName(normalized: string, targetDir: string): string {
  const scoped = extractScopedName(normalized)

  if (scoped !== undefined) {
    validateScopedName(scoped)

    return scoped.toLowerCase()
  }

  const rawName = path.basename(targetDir)

  if (
    rawName.length === 0 ||
    rawName.length > maxNameLength ||
    !segmentPattern.test(rawName) ||
    reservedNames.has(rawName.toLowerCase())
  ) {
    throw new Error(
      `Invalid application name "${rawName || normalized}". Use letters, numbers, hyphens, dots or underscores, starting with a letter or number (for example, "my-app").`,
    )
  }

  return rawName.toLowerCase()
}

function extractScopedName(normalized: string): string | undefined {
  const parts = normalized.split(/[\\/]/).filter((part) => part.length > 0)
  const scope = parts.at(-2)
  const name = parts.at(-1)

  if (scope?.startsWith('@') && name !== undefined) return `${scope}/${name}`

  return undefined
}

function validateScopedName(scoped: string): void {
  const [scopeWithAt = '', name = ''] = scoped.split('/')
  const scope = scopeWithAt.slice(1)

  if (
    scoped.length > maxNameLength ||
    !segmentPattern.test(scope) ||
    !segmentPattern.test(name) ||
    reservedNames.has(name.toLowerCase())
  ) {
    throw new Error(
      `Invalid application name "${scoped}". Use a valid scoped name, such as "@acme/my-app", or a simple name like "my-app".`,
    )
  }
}

function formatDisplayDir(cwd: string, targetDir: string): string {
  const relative = path.relative(cwd, targetDir)

  if (relative === '') return '.'

  return relative
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)

    if (code < 0x20 || code === 0x7f) return true
  }

  return false
}
