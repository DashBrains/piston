import {
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { styleText } from 'node:util'
import { type CommandRunner, runChildCommand } from './exec.js'
import {
  type PistonDependencies,
  assertLocalPackagesBuilt,
  findLocalWorkspace,
  localTarballsDirectory,
  packLocalPackages,
} from './local.js'
import { type TargetApplication, resolveTarget } from './name.js'
import {
  type PackageManager,
  installArgs,
  installCommand,
  scriptCommand,
} from './package-manager.js'
import { renderFiles } from './template.js'
import { type ReleaseVersions, readVersions } from './versions.js'

export interface CreateOptions {
  readonly directory: string
  readonly cwd: string
  readonly pm: PackageManager
  readonly eslint: boolean
  readonly install: boolean
  readonly git: boolean
  readonly stdout: NodeJS.WritableStream
  readonly stderr: NodeJS.WritableStream
  readonly runCommand?: CommandRunner
  readonly versions?: ReleaseVersions
  readonly localWorkspace?: string | null
  readonly packLocal?: typeof packLocalPackages
  readonly inheritInstallStdio?: boolean
}

/** Creates a new Piston application in the target directory. */
export async function createApplication(
  options: CreateOptions,
): Promise<TargetApplication> {
  const target = resolveTarget(options.directory, options.cwd)
  const createdDir = assertEmptyDirectory(target.targetDir, target.displayDir)
  const versions = options.versions ?? readVersions()

  const localWorkspace =
    options.localWorkspace === undefined
      ? findLocalWorkspace(versions.piston)
      : (options.localWorkspace ?? undefined)

  if (localWorkspace !== undefined) assertLocalPackagesBuilt(localWorkspace)

  const runCommand = options.runCommand ?? runChildCommand
  const packLocal = options.packLocal ?? packLocalPackages

  options.stdout.write(
    `Creating Piston application in ${target.displayDir}...\n`,
  )

  const writtenRoots = new Set<string>()

  try {
    if (createdDir) mkdirSync(target.targetDir, { recursive: true })
    if (localWorkspace !== undefined) writtenRoots.add(localTarballsDirectory)

    const piston: PistonDependencies =
      localWorkspace !== undefined
        ? await packLocal(
            localWorkspace,
            target.targetDir,
            versions.piston,
            runCommand,
          )
        : publishedDependencies(versions.piston)

    const files = renderFiles({
      packageName: target.packageName,
      pm: options.pm,
      piston,
      peers: versions.peers,
      eslint: options.eslint,
      local: localWorkspace !== undefined,
    })

    for (const file of files) {
      const topEntry = file.path.split('/', 1)[0]

      if (topEntry !== undefined) writtenRoots.add(topEntry)

      const fullPath = path.join(target.targetDir, file.path)
      mkdirSync(path.dirname(fullPath), { recursive: true })
      writeFileSync(fullPath, file.content)
    }
  } catch (error) {
    const cleanup = rollback(target.targetDir, createdDir, writtenRoots)
    const message = error instanceof Error ? error.message : String(error)

    throw new Error(`${message} ${cleanup}`)
  }

  if (options.git) {
    await initGit(target.targetDir, options.stderr, runCommand)
  }

  if (options.install) {
    options.stdout.write(`Installing packages with ${options.pm}...\n`)

    await installPackages(
      target.targetDir,
      target.displayDir,
      options.pm,
      options.inheritInstallStdio ?? true,
      runCommand,
    )
  }

  options.stdout.write(
    formatSuccess(
      target.displayDir,
      options.pm,
      options.install,
      options.eslint,
      options.stdout,
    ),
  )

  return target
}

function assertEmptyDirectory(targetDir: string, displayDir: string): boolean {
  if (!existsSync(targetDir)) return true

  const stats = statSync(targetDir)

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

  return false
}

function publishedDependencies(version: string): PistonDependencies {
  const range = `^${version}`

  return { core: range, database: range, cli: range }
}

function rollback(
  targetDir: string,
  createdDir: boolean,
  writtenRoots: ReadonlySet<string>,
): string {
  try {
    if (createdDir) {
      rmSync(targetDir, { recursive: true, force: true })
    } else {
      for (const entry of writtenRoots) {
        rmSync(path.join(targetDir, entry), { recursive: true, force: true })
      }
    }

    return 'Removed partial files, so nothing was left behind.'
  } catch {
    return `Could not clean up partial files in "${targetDir}". Remove that folder before trying again.`
  }
}

async function initGit(
  targetDir: string,
  stderr: NodeJS.WritableStream,
  runCommand: CommandRunner,
): Promise<void> {
  const result = await runCommand('git', ['init'], {
    cwd: targetDir,
    stdio: 'pipe',
  })

  if (result.exitCode === 0) return

  if (result.errorCode === 'ENOENT') {
    stderr.write('Skipped git setup: git was not found on your PATH.\n')

    return
  }

  stderr.write('Skipped git setup: "git init" exited with an error.\n')
}

async function installPackages(
  targetDir: string,
  displayDir: string,
  pm: PackageManager,
  inheritStdio: boolean,
  runCommand: CommandRunner,
): Promise<void> {
  const result = await runCommand(pm, installArgs(), {
    cwd: targetDir,
    stdio: inheritStdio ? 'inherit' : 'pipe',
  })

  if (result.exitCode === 0) return

  const cdStep = displayDir === '.' ? '' : `cd ${displayDir} && `

  if (result.errorCode === 'ENOENT') {
    throw new Error(
      `Could not run "${pm}": command not found. Your application files were written to "${displayDir}". Install ${pm} or run another package manager inside that folder (for example, "${cdStep}npm install").`,
    )
  }

  throw new Error(
    `Installing packages with "${installCommand(pm)}" failed. Check your network connection and package manager setup. Your application files were written to "${displayDir}"; run "${cdStep}${installCommand(pm)}" once the problem is fixed, or remove the folder.`,
  )
}

function formatSuccess(
  displayDir: string,
  pm: PackageManager,
  installed: boolean,
  eslint: boolean,
  stream: NodeJS.WritableStream,
): string {
  const heading = styleText('green', `Created ${displayDir}.`, { stream })
  const steps: string[] = []

  if (displayDir !== '.') steps.push(`  cd ${displayDir}`)
  if (!installed) steps.push(`  ${installCommand(pm)}`)

  steps.push(`  ${scriptCommand(pm, 'dev')}`)

  const extra = [
    `  ${scriptCommand(pm, 'test')}`,
    ...(eslint ? [`  ${scriptCommand(pm, 'lint')}`] : []),
  ]

  return [
    '',
    heading,
    '',
    'Next steps:',
    ...steps,
    '',
    'Run tests' + (eslint ? ' and lint' : '') + ' with:',
    ...extra,
    '',
  ].join('\n')
}
