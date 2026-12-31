import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { type CommandRunner, runChildCommand } from './exec.js'

/**
 * Local checkout support before @pistonjs/* packages are published to npm.
 * Remove this file and its two calls in create.ts once releases ship on npm.
 */

export const localTarballsDirectory = '.piston-local'

export interface PistonDependencies {
  readonly core: string
  readonly database: string
  readonly cli: string
}

const localPackages = ['core', 'database', 'cli'] as const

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

/** Packs core, database and cli into the new application so workspace:* resolves outside the repo. */
export async function packLocalPackages(
  workspaceRoot: string,
  targetDir: string,
  version: string,
  runCommand: CommandRunner = runChildCommand,
): Promise<PistonDependencies> {
  const destination = path.join(targetDir, localTarballsDirectory)
  mkdirSync(destination, { recursive: true })

  const tarballs: Record<(typeof localPackages)[number], string> = {
    core: '',
    database: '',
    cli: '',
  }

  for (const name of localPackages) {
    const fileName = `pistonjs-${name}-${version}.tgz`
    const outPath = path.join(destination, fileName)
    const packageDir = path.join(workspaceRoot, 'packages', name)

    const result = await runCommand('pnpm', ['pack', '--out', outPath], {
      cwd: packageDir,
      stdio: 'pipe',
    })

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

    tarballs[name] = `file:./${localTarballsDirectory}/${fileName}`
  }

  return tarballs
}
