import { randomBytes } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { styleText } from 'node:util'
import {
  type CommandRunner,
  InterruptedError,
  runChildCommand,
} from './exec.js'
import {
  assertLocalPackagesBuilt,
  findLocalWorkspace,
  localDependencies,
  packLocalPackages,
  publishedDependencies,
} from './local.js'
import { type TargetApplication, resolveTarget } from './name.js'
import {
  type PackageManager,
  installArgs,
  installCommand,
  quoteShellPath,
  resumeInstallCommand,
  scriptCommand,
} from './package-manager.js'
import {
  assertAvailableDirectory,
  findParentGitRepository,
  findParentPnpmWorkspace,
  writeApplicationFiles,
} from './target-fs.js'
import { renderFiles } from './template.js'
import { readVersions } from './versions.js'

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
}

/** Creates a new Piston application in the target directory without ever deleting existing files. */
export async function createApplication(
  options: CreateOptions,
): Promise<TargetApplication> {
  const target = resolveTarget(options.directory, options.cwd)
  assertAvailableDirectory(target.targetDir, target.displayDir)

  const versions = readVersions()
  const localWorkspace = findLocalWorkspace(versions.piston)

  if (localWorkspace !== undefined) assertLocalPackagesBuilt(localWorkspace)

  const parentWorkspace =
    options.pm === 'pnpm'
      ? findParentPnpmWorkspace(target.targetDir)
      : undefined

  const inGitRepo =
    options.git && findParentGitRepository(target.targetDir) !== undefined

  const piston =
    localWorkspace !== undefined
      ? localDependencies(versions.piston)
      : publishedDependencies(versions.piston)

  const secretKey = randomBytes(32).toString('hex')

  const files = renderFiles({
    packageName: target.packageName,
    workerName: target.workerName,
    secretKey,
    piston,
    peers: versions.peers,
    eslint: options.eslint,
    local: localWorkspace !== undefined,
    pnpmWorkspace: options.pm === 'pnpm' && parentWorkspace === undefined,
  })

  const runCommand = options.runCommand ?? runChildCommand

  options.stdout.write(
    `Creating Piston application in ${target.displayDir}...\n`,
  )

  if (localWorkspace !== undefined) {
    const stagingDir = mkdtempSync(path.join(os.tmpdir(), 'create-piston-'))

    try {
      const tarballs = await packLocalPackages(
        localWorkspace,
        stagingDir,
        versions.piston,
        runCommand,
      )

      assertAvailableDirectory(target.targetDir, target.displayDir)
      writeApplicationFiles(target, files, tarballs)
    } finally {
      rmSync(stagingDir, { recursive: true, force: true })
    }
  } else {
    writeApplicationFiles(target, files, [])
  }

  if (parentWorkspace !== undefined) {
    options.stdout.write(
      formatParentWorkspaceNote(options.cwd, parentWorkspace),
    )
  }

  if (options.git) {
    if (inGitRepo) {
      options.stdout.write(
        'Skipped git init because this folder is inside a Git repository.\n',
      )
    } else {
      await initGit(
        target.targetDir,
        target.displayDir,
        options.stderr,
        runCommand,
      )
    }
  }

  // Inside a workspace, an install also changes the parent's lockfile.
  const install = options.install && parentWorkspace === undefined

  if (install) {
    options.stdout.write(`Installing packages with ${options.pm}...\n`)

    await installPackages(
      target.targetDir,
      target.displayDir,
      options.pm,
      runCommand,
    )
  }

  options.stdout.write(
    formatSuccess(
      target.displayDir,
      options.pm,
      install,
      options.eslint,
      options.stdout,
    ),
  )

  return target
}

function formatParentWorkspaceNote(cwd: string, workspaceFile: string): string {
  const displayPath =
    path.relative(realpathSync(cwd), workspaceFile) || workspaceFile

  return [
    `Found a parent pnpm workspace at ${displayPath}.`,
    'Skipped pnpm-workspace.yaml and the install. Check that "packages" in that file includes this folder, and add these lines so esbuild and workerd can run their install scripts:',
    '  allowBuilds:',
    '    esbuild: true',
    '    workerd: true',
    '',
  ].join('\n')
}

async function initGit(
  targetDir: string,
  displayDir: string,
  stderr: NodeJS.WritableStream,
  runCommand: CommandRunner,
): Promise<void> {
  const result = await runCommand('git', ['init'], {
    cwd: targetDir,
    stdio: 'pipe',
  })

  if (result.signal === 'SIGINT') {
    throw new InterruptedError(
      `Stopped during git init. Your application files are in "${displayDir}".`,
    )
  }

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
  runCommand: CommandRunner,
): Promise<void> {
  const result = await runCommand(pm, installArgs(), {
    cwd: targetDir,
    stdio: 'inherit',
  })

  const resume = resumeInstallCommand(displayDir, pm)

  if (result.signal === 'SIGINT') {
    throw new InterruptedError(
      `Installation stopped. Your application files are in "${displayDir}". Resume with:\n  ${resume}`,
    )
  }

  if (result.exitCode === 0) return

  if (result.errorCode === 'ENOENT') {
    const fallback = resumeInstallCommand(displayDir, 'npm')

    throw new Error(
      `Could not run "${pm}": command not found. Your application files are in "${displayDir}". Install ${pm}, or run another package manager inside that folder:\n  ${fallback}`,
    )
  }

  throw new Error(
    `Installing packages with "${installCommand(pm)}" failed. Check your network connection and package manager setup. Your application files are in "${displayDir}". Resume with:\n  ${resume}`,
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

  if (displayDir !== '.') steps.push(`  cd ${quoteShellPath(displayDir)}`)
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
