import { type StdioOptions, spawn } from 'node:child_process'

export interface CommandOptions {
  readonly cwd: string
  readonly stdio?: 'inherit' | 'pipe'
}

export interface CommandResult {
  readonly exitCode: number | null
  readonly signal?: NodeJS.Signals
  readonly stderr: string
  readonly errorCode?: string
}

export type CommandRunner = (
  command: string,
  args: readonly string[],
  options: CommandOptions,
) => Promise<CommandResult>

/** Signals that the user interrupted an operation with Ctrl+C (exit code 130). */
export class InterruptedError extends Error {
  readonly exitCode = 130

  constructor(message: string) {
    super(message)
    this.name = 'InterruptedError'
  }
}

const windowsCommandWord = /^[a-zA-Z0-9._-]+$/
const windowsSafeArg = /^[a-zA-Z0-9._:/\\-]+$/

/**
 * Formats a command built from fixed words and paths for cmd.exe on Windows.
 * Never pass untrusted user input here; target paths go in spawn's cwd option.
 */
export function buildWindowsCommand(
  command: string,
  args: readonly string[],
): string {
  if (!windowsCommandWord.test(command)) {
    throw new Error(`Unsupported command "${command}".`)
  }

  return [command, ...args.map(quoteWindowsArg)].join(' ')
}

function quoteWindowsArg(arg: string): string {
  if (arg.length === 0) return '""'
  if (windowsSafeArg.test(arg)) return arg

  if (/[\r\n\0"]/.test(arg)) {
    throw new Error(`Unsupported argument for Windows shell: "${arg}".`)
  }

  // Prevent cmd.exe from expanding %VAR% inside double quotes.
  return `"${arg.replaceAll('%', '"^%"')}"`
}

/** Runs a child command, using a shell on Windows so .cmd shims resolve. */
export function runChildCommand(
  command: string,
  args: readonly string[],
  options: CommandOptions,
): Promise<CommandResult> {
  return new Promise((resolve) => {
    const mode = options.stdio ?? 'pipe'

    const stdio: StdioOptions =
      mode === 'inherit' ? 'inherit' : ['ignore', 'pipe', 'pipe']

    const child =
      process.platform === 'win32'
        ? spawn(buildWindowsCommand(command, args), {
            cwd: options.cwd,
            stdio,
            shell: true,
          })
        : spawn(command, [...args], {
            cwd: options.cwd,
            stdio,
          })

    let stderr = ''

    if (child.stderr !== null) {
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8')
      })
    }

    let interrupted = false

    const onSigint = (): void => {
      interrupted = true

      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGINT')
      }
    }

    process.once('SIGINT', onSigint)

    let settled = false

    const finish = (result: CommandResult): void => {
      if (settled) return

      settled = true
      process.off('SIGINT', onSigint)
      resolve(result)
    }

    child.on('error', (error: NodeJS.ErrnoException) => {
      finish({
        exitCode: null,
        stderr: error.message,
        ...(error.code !== undefined && { errorCode: error.code }),
      })
    })

    child.on('close', (code, signal) => {
      const resolvedSignal = interrupted ? 'SIGINT' : (signal ?? undefined)

      finish({
        exitCode: code,
        stderr,
        ...(resolvedSignal !== undefined && { signal: resolvedSignal }),
      })
    })
  })
}
