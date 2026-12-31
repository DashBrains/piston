import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { type CreateOptions, createApplication } from './create.js'
import { type CommandRunner, InterruptedError } from './exec.js'
import { type TargetApplication, resolveTarget } from './name.js'
import {
  type PackageManager,
  detectPackageManager,
  parsePackageManager,
} from './package-manager.js'
import { readVersions } from './versions.js'

export { createApplication }
export type { CreateOptions, PackageManager, TargetApplication }

export interface RunEnvironment {
  readonly cwd?: string
  readonly env?: NodeJS.ProcessEnv
  readonly stdin?: NodeJS.ReadableStream
  readonly stdout?: NodeJS.WritableStream
  readonly stderr?: NodeJS.WritableStream
  readonly runCommand?: CommandRunner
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

const defaultDirectory = 'my-app'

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
  const isTTY = isTerminal(stdin) && isTerminal(stdout)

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
    stdout.write(`${readVersions().piston}\n`)

    return 0
  }

  try {
    const pm =
      parsed.pm !== undefined
        ? parsePackageManager(parsed.pm)
        : detectPackageManager(env.npm_config_user_agent)

    const { directory, eslint } = await resolveInputs(
      parsed,
      cwd,
      isTTY,
      stdin,
      stdout,
    )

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
    })

    return 0
  } catch (error) {
    if (error instanceof InterruptedError) {
      stderr.write(`${error.message.trimEnd()}\n`)

      return error.exitCode
    }

    if (isAbortError(error)) {
      stderr.write('\nCancelled.\n')

      return 130
    }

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

async function resolveInputs(
  parsed: ParsedCli,
  cwd: string,
  isTTY: boolean,
  stdin: NodeJS.ReadableStream,
  stdout: NodeJS.WritableStream,
): Promise<{ readonly directory: string; readonly eslint: boolean }> {
  const needsDirectory = parsed.directory === undefined && !parsed.yes
  const needsEslint = parsed.eslint === undefined && !parsed.yes && isTTY

  if (needsDirectory && !isTTY) {
    throw new Error(
      `Missing application directory. Pass a directory name, such as "create-piston ${defaultDirectory}", or pass --yes to use "${defaultDirectory}".`,
    )
  }

  if (!needsDirectory && !needsEslint) {
    return {
      directory: parsed.directory ?? defaultDirectory,
      eslint: parsed.eslint ?? false,
    }
  }

  const rl = createInterface({ input: stdin, output: stdout })

  try {
    let directory = parsed.directory ?? defaultDirectory

    if (needsDirectory) {
      const answer = (
        await rl.question(`Application directory (${defaultDirectory}): `)
      ).trim()

      directory = answer.length > 0 ? answer : defaultDirectory
      // Reports a bad name before the next question.
      resolveTarget(directory, cwd)
    }

    let eslint = parsed.eslint ?? false

    if (needsEslint) {
      const answer = (await rl.question('Add ESLint? (y/N) '))
        .trim()
        .toLowerCase()

      eslint = answer === 'y' || answer === 'yes'
    }

    return { directory, eslint }
  } finally {
    rl.close()
  }
}

function isTerminal(stream: object): boolean {
  return 'isTTY' in stream && stream.isTTY === true
}

function isAbortError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'AbortError' ||
      ('code' in error && error.code === 'ABORT_ERR'))
  )
}

function helpText(): string {
  return [
    'Usage: create-piston [directory] [options]',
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
