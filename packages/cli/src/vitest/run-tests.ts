import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { constants } from 'node:os'
import path from 'node:path'

export function runTests(
  root: string,
  args: readonly string[],
): Promise<number> {
  const manifest = findVitest(root)

  const { bin } = JSON.parse(readFileSync(manifest, 'utf8')) as {
    bin: { vitest: string }
  }

  const entry = path.resolve(path.dirname(manifest), bin.vitest)

  const child = spawn(process.execPath, [entry, 'run', ...args], {
    cwd: root,
    stdio: 'inherit',
  })

  const interrupt = () => {
    // Ctrl-C in a terminal reaches Vitest too, and a second one would force it.
    if (!process.stdin.isTTY) child.kill('SIGINT')
  }

  const terminate = () => {
    child.kill('SIGTERM')
  }

  process.on('SIGINT', interrupt)
  process.on('SIGTERM', terminate)

  return new Promise<number>((resolve, reject) => {
    child.once('error', reject)

    child.once('exit', (code, signal) => {
      resolve(code ?? (signal === null ? 1 : 128 + constants.signals[signal]))
    })
  }).finally(() => {
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', terminate)
  })
}

function findVitest(root: string): string {
  const require = createRequire(path.join(root, 'package.json'))

  try {
    return require.resolve('vitest/package.json')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'MODULE_NOT_FOUND')
      throw error

    throw new Error(
      'Install vitest as a development dependency to run piston test.',
      { cause: error },
    )
  }
}
