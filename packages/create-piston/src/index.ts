import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { type CreateOptions, createApplication } from './create.js'
import { type CommandRunner } from './exec.js'
import { type packLocalPackages } from './local.js'
import { type TargetApplication } from './name.js'
import {
  type PackageManager,
  detectPackageManager,
  parsePackageManager,
} from './package-manager.js'
import { type ReleaseVersions, readVersions } from './versions.js'

export { createApplication }
export type { CreateOptions, PackageManager, TargetApplication }

export interface RunEnvironment {
  readonly cwd?: string
  readonly env?: NodeJS.ProcessEnv
  readonly stdin?: NodeJS.ReadableStream
  readonly stdout?: NodeJS.WritableStream
  readonly stderr?: NodeJS.WritableStream
  readonly isTTY?: boolean
  readonly prompt?: (question: string) => Promise<string>
  readonly runCommand?: CommandRunner
  readonly versions?: ReleaseVersions
  readonly localWorkspace?: string | null
  readonly packLocal?: typeof packLocalPackages
  readonly inheritInstallStdio?: boolean
}

interface ParsedCli {
  readonly help: boolean
  readonly version: boolean
  readonly directory: string | undefined
  readonly pm: string | undefined
  readonly eslint: boolean | undefined
  readonly install: boolean
  readonly git: boolean
  readonly yes: boolean
}

/** Runs the create-piston command and returns the exit code. */
export async function run(
  args: readonly string[],
  runtime: RunEnvironment = {},
): Promise<number> {
  const cwd = runtime.cwd ?? process.cwd()
  const env = runtime.env ?? process.env
  const stdin = runtime.stdin ?? process.stdin
  const stdout = runtime.stdout ?? process.stdout
  const stderr = runtime.stderr ?? process.stderr

  const isTTY = runtime.isTTY ?? (isTerminal(stdin) && isTerminal(stdout))

  let parsed: ParsedCli

  try {
    parsed = parseCliArgs(args)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    stderr.write(`${message}\nRun "create-piston --help" for usage.\n`)

    return 2
  }

  if (parsed.help) {
    stdout.write(helpText())

    return 0
  }

  if (parsed.version) {
    const versions = runtime.versions ?? readVersions()
    stdout.write(`${versions.piston}\n`)

    return 0
  }

  try {
    const pm =
      parsed.pm !== undefined
        ? parsePackageManager(parsed.pm)
        : detectPackageManager(env.npm_config_user_agent)

    const ask = runtime.prompt ?? createTerminalPrompt(stdin, stdout)

    const directory = await resolveDirectory(
      parsed.directory,
      parsed.yes,
      isTTY,
      ask,
    )

    const eslint = await resolveEslint(parsed.eslint, parsed.yes, isTTY, ask)

    await createApplication({
      directory,
      cwd,
      pm,
      eslint,
      install: parsed.install,
      git: parsed.git,
      stdout,
      stderr,
      ...(runtime.runCommand !== undefined && {
        runCommand: runtime.runCommand,
      }),
      ...(runtime.versions !== undefined && { versions: runtime.versions }),
      ...(runtime.localWorkspace !== undefined && {
        localWorkspace: runtime.localWorkspace,
      }),
      ...(runtime.packLocal !== undefined && { packLocal: runtime.packLocal }),
      ...(runtime.inheritInstallStdio !== undefined && {
        inheritInstallStdio: runtime.inheritInstallStdio,
      }),
    })

    return 0
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    stderr.write(`${message.trimEnd()}\n`)

    return 1
  }
}

function parseCliArgs(args: readonly string[]): ParsedCli {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    allowNegative: true,
    strict: true,
    options: {
      pm: { type: 'string' },
      eslint: { type: 'boolean' },
      install: { type: 'boolean' },
      git: { type: 'boolean' },
      yes: { type: 'boolean', short: 'y' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  })

  if (positionals.length > 1) {
    throw new Error(
      `Unexpected extra argument "${positionals[1]}". Pass only one directory name.`,
    )
  }

  return {
    help: values.help ?? false,
    version: values.version ?? false,
    directory: positionals[0],
    pm: values.pm,
    eslint: values.eslint,
    install: values.install ?? true,
    git: values.git ?? true,
    yes: values.yes ?? false,
  }
}

async function resolveDirectory(
  directory: string | undefined,
  yes: boolean,
  isTTY: boolean,
  ask: (question: string) => Promise<string>,
): Promise<string> {
  if (directory !== undefined) return directory

  if (!isTTY || yes) {
    throw new Error(
      'Missing application directory. Pass a directory name, such as "create-piston my-app".',
    )
  }

  const answer = (await ask('Application directory (my-app): ')).trim()

  return answer.length > 0 ? answer : 'my-app'
}

async function resolveEslint(
  eslint: boolean | undefined,
  yes: boolean,
  isTTY: boolean,
  ask: (question: string) => Promise<string>,
): Promise<boolean> {
  if (eslint !== undefined) return eslint
  if (!isTTY || yes) return false

  const answer = (await ask('Add ESLint? (y/N) ')).trim().toLowerCase()

  return answer === 'y' || answer === 'yes'
}

function createTerminalPrompt(
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream,
): (question: string) => Promise<string> {
  return async (question: string): Promise<string> => {
    const rl = createInterface({ input, output })

    try {
      return await rl.question(question)
    } finally {
      rl.close()
    }
  }
}

function isTerminal(stream: object): boolean {
  return 'isTTY' in stream && stream.isTTY === true
}

function helpText(): string {
  return [
    'Usage: create-piston <directory> [options]',
    '',
    'Options:',
    '  --pm <npm|pnpm|yarn|bun>  Package manager to use for install and next steps',
    '  --eslint                  Add ESLint with a flat config for Piston',
    '  --no-install              Skip installing dependencies',
    '  --no-git                  Skip initializing a Git repository',
    '  -y, --yes                 Skip interactive prompts and use defaults',
    '  -h, --help                Show this help message',
    '  -v, --version             Show the create-piston version',
    '',
  ].join('\n')
}
