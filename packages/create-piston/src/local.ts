import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  type CommandRunner,
  InterruptedError,
  runChildCommand,
} from './exec.js'

/**
 * Local checkout support before @pistonjs/* packages are published to npm.
 * Remove this file and its calls in create.ts once releases ship on npm.
 */

export const localTarballsDirectory = '.piston-local'

export interface PistonDependencies {
  readonly core: string
  readonly database: string
  readonly jobs: string
  readonly objects: string
  readonly storage: string
  readonly cli: string
}

export interface StagedTarball {
  readonly fileName: string
  readonly sourcePath: string
}

const localPackages = [
  'core',
  'database',
  'jobs',
  'objects',
  'storage',
  'cli',
] as const

const defaultPackageRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
)

/** Returns the Piston repository root when running from an unpublished checkout. */
export function findLocalWorkspace(
  version: string,
  packageRoot: string = defaultPackageRoot,
): string | undefined {
  if (version !== '0.0.0') return undefined

  const packagesDir = path.resolve(packageRoot, '..')

  const hasSiblings = localPackages.every((name) =>
    existsSync(path.join(packagesDir, name, 'package.json')),
  )

  if (!hasSiblings) return undefined

  return path.resolve(packagesDir, '..')
}

/** Verifies every packed package has a dist/ build before touching the target folder. */
export function assertLocalPackagesBuilt(workspaceRoot: string): void {
  const missing = localPackages.filter(
    (name) => !existsSync(path.join(workspaceRoot, 'packages', name, 'dist')),
  )

  if (missing.length === 0) return

  const list = missing.map((name) => `packages/${name}`).join(', ')

  throw new Error(
    `Built Piston packages are missing (${list}). Run "pnpm build:packages" from the Piston repository first.`,
  )
}

/** Dependency specifiers pointing at locally packed tarballs inside the application. */
export function localDependencies(version: string): PistonDependencies {
  return {
    core: `file:./${localTarballsDirectory}/pistonjs-core-${version}.tgz`,
    database: `file:./${localTarballsDirectory}/pistonjs-database-${version}.tgz`,
    jobs: `file:./${localTarballsDirectory}/pistonjs-jobs-${version}.tgz`,
    objects: `file:./${localTarballsDirectory}/pistonjs-objects-${version}.tgz`,
    storage: `file:./${localTarballsDirectory}/pistonjs-storage-${version}.tgz`,
    cli: `file:./${localTarballsDirectory}/pistonjs-cli-${version}.tgz`,
  }
}

/** Dependency specifiers for published @pistonjs/* releases. */
export function publishedDependencies(version: string): PistonDependencies {
  const range = `^${version}`

  return {
    core: range,
    database: range,
    jobs: range,
    objects: range,
    storage: range,
    cli: range,
  }
}

/** Packs core, database, jobs, objects, storage and cli into a private temporary directory before touching the target. */
export async function packLocalPackages(
  workspaceRoot: string,
  stagingDir: string,
  version: string,
  runCommand: CommandRunner = runChildCommand,
): Promise<readonly StagedTarball[]> {
  const staged: StagedTarball[] = []

  for (const name of localPackages) {
    const fileName = `pistonjs-${name}-${version}.tgz`
    const outPath = path.join(stagingDir, fileName)
    const packageDir = path.join(workspaceRoot, 'packages', name)

    const result = await runCommand('pnpm', ['pack', '--out', outPath], {
      cwd: packageDir,
      stdio: 'pipe',
    })

    if (result.signal === 'SIGINT') {
      throw new InterruptedError(
        'Cancelled before writing any application files.',
      )
    }

    if (result.errorCode === 'ENOENT') {
      throw new Error(
        'Could not run "pnpm pack": pnpm was not found. Local mode requires pnpm to pack the Piston packages.',
      )
    }

    if (result.exitCode !== 0) {
      const detail = result.stderr.trim()
      const suffix = detail.length > 0 ? ` ${detail}` : ''

      throw new Error(
        `Failed to pack @pistonjs/${name} from the local checkout.${suffix}`,
      )
    }

    staged.push({ fileName, sourcePath: outPath })
  }

  return staged
}
