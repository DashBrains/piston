import {
  type Stats,
  lstatSync,
  mkdirSync,
  realpathSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { type StagedTarball, localTarballsDirectory } from './local.js'
import { type TargetApplication } from './name.js'
import { type TemplateFile } from './template.js'

/** Checks that targetDir is missing or an empty directory, treating dangling symlinks as existing. */
export function assertAvailableDirectory(
  targetDir: string,
  displayDir: string,
): void {
  let linkStats: Stats

  try {
    linkStats = lstatSync(targetDir)
  } catch (error) {
    if (isErrorCode(error, 'ENOENT')) return

    if (isErrorCode(error, 'ENOTDIR')) {
      throw new Error(
        `Cannot create "${displayDir}": a parent path is not a directory. Choose another directory name.`,
      )
    }

    throw error
  }

  let stats: Stats = linkStats

  if (linkStats.isSymbolicLink()) {
    try {
      stats = statSync(targetDir)
    } catch (error) {
      if (isErrorCode(error, 'ENOENT')) {
        throw new Error(
          `"${displayDir}" already exists as a broken symbolic link. Choose another directory name.`,
        )
      }

      throw error
    }
  }

  if (!stats.isDirectory()) {
    throw new Error(
      `"${displayDir}" is a file, not a directory. Choose another directory name.`,
    )
  }

  if (readdirSync(targetDir).length > 0) {
    throw new Error(
      `Directory "${displayDir}" is not empty. Choose another directory name or empty it first.`,
    )
  }
}

/**
 * Writes rendered files and staged tarballs exclusively (flag 'wx') so existing
 * files and dangling symlinks are never replaced, and never deletes anything on failure.
 */
export function writeApplicationFiles(
  target: TargetApplication,
  files: readonly TemplateFile[],
  tarballs: readonly StagedTarball[],
): void {
  const writes: Array<{
    readonly relativePath: string
    readonly data: string | Buffer
    readonly mode?: number
  }> = [
    ...tarballs.map((tarball) => ({
      relativePath: `${localTarballsDirectory}/${tarball.fileName}`,
      data: readFileSync(tarball.sourcePath),
    })),
    ...files.map((file) => ({
      relativePath: file.path,
      data: file.content,
      ...(file.mode !== undefined && { mode: file.mode }),
    })),
  ]

  let currentPath = target.displayDir

  try {
    mkdirSync(target.targetDir, { recursive: true })

    for (const entry of writes) {
      currentPath = entry.relativePath
      const fullPath = path.join(target.targetDir, entry.relativePath)
      mkdirSync(path.dirname(fullPath), { recursive: true })

      writeFileSync(fullPath, entry.data, {
        flag: 'wx',
        ...(entry.mode !== undefined && { mode: entry.mode }),
      })
    }
  } catch (error) {
    const reason = isErrorCode(error, 'EEXIST')
      ? 'file already exists'
      : error instanceof Error
        ? error.message
        : String(error)

    throw new Error(
      `Could not write "${currentPath}": ${reason}. Partial files may remain in "${target.displayDir}"; inspect or remove that folder before trying again.`,
    )
  }
}

/** Finds a pnpm-workspace.yaml in any ancestor directory above targetDir. */
export function findParentPnpmWorkspace(targetDir: string): string | undefined {
  let current = physicalParent(targetDir)

  while (true) {
    const candidate = path.join(current, 'pnpm-workspace.yaml')

    if (isFile(candidate)) return candidate

    const parent = path.dirname(current)

    if (parent === current) return undefined

    current = parent
  }
}

/** Finds a .git directory or file (for worktrees and submodules) in any ancestor above targetDir. */
export function findParentGitRepository(targetDir: string): string | undefined {
  let current = physicalParent(targetDir)

  while (true) {
    const candidate = path.join(current, '.git')

    if (entryExists(candidate)) return candidate

    const parent = path.dirname(current)

    if (parent === current) return undefined

    current = parent
  }
}

/** Follows links, because Git and pnpm look for their files from the real folder. */
function physicalParent(targetDir: string): string {
  const parent = path.dirname(path.resolve(targetDir))

  try {
    return realpathSync(parent)
  } catch (error) {
    if (!isErrorCode(error, 'ENOENT')) throw error

    return path.join(physicalParent(parent), path.basename(parent))
  }
}

function isFile(filePath: string): boolean {
  try {
    return statSync(filePath).isFile()
  } catch {
    return false
  }
}

function entryExists(entryPath: string): boolean {
  try {
    statSync(entryPath)

    return true
  } catch {
    return false
  }
}

function isErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === code
  )
}
