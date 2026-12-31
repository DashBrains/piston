import { spawn } from 'node:child_process'

export interface CommandOptions {
  readonly cwd: string
  readonly stdio?: 'inherit' | 'pipe'
}

export interface CommandResult {
  readonly exitCode: number | null
  readonly stderr: string
  readonly errorCode?: string
}

export type CommandRunner = (
  command: string,
  args: readonly string[],
  options: CommandOptions,
) => Promise<CommandResult>

/** Runs a child command without invoking a shell. */
export function runChildCommand(
  command: string,
  args: readonly string[],
  options: CommandOptions,
): Promise<CommandResult> {
  return new Promise((resolve) => {
    const mode = options.stdio ?? 'pipe'

    const child = spawn(command, [...args], {
      cwd: options.cwd,
      stdio: mode === 'inherit' ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    })

    let stderr = ''

    if (child.stderr !== null) {
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8')
      })
    }

    child.on('error', (error: NodeJS.ErrnoException) => {
      resolve({
        exitCode: null,
        stderr: error.message,
        ...(error.code !== undefined && { errorCode: error.code }),
      })
    })

    child.on('close', (code) => {
      resolve({ exitCode: code, stderr })
    })
  })
}
