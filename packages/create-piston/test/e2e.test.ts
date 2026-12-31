import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'

const execFileAsync = promisify(execFile)

const binPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'bin',
  'create-piston.js',
)

async function runChecked(
  command: string,
  args: readonly string[],
  cwd: string,
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(command, [...args], {
    cwd,
    env: { ...process.env, CI: 'true' },
    maxBuffer: 10 * 1024 * 1024,
  })
}

test('scaffolds, installs, builds, tests, migrates, lints and typechecks outside the workspace', async () => {
  const scratchRoot = mkdtempSync(path.join(os.tmpdir(), 'create-piston-e2e-'))
  const appDir = path.join(scratchRoot, 'starter-app')

  try {
    const createResult = await runChecked(
      process.execPath,
      [binPath, 'starter-app', '--yes', '--eslint', '--pm', 'pnpm'],
      scratchRoot,
    )

    expect(createResult.stdout).toContain('Created starter-app.')
    expect(existsSync(path.join(appDir, '.git'))).toBe(true)
    expect(existsSync(path.join(appDir, 'eslint.config.mjs'))).toBe(true)

    const testResult = await runChecked(
      'pnpm',
      ['exec', 'vitest', 'run'],
      appDir,
    )

    expect(testResult.stdout).toContain(
      'test/controllers/home_controller_test.ts',
    )

    expect(testResult.stdout).toContain('1 passed')

    await runChecked('pnpm', ['exec', 'vite', 'build'], appDir)
    await runChecked('pnpm', ['exec', 'tsc', '--noEmit'], appDir)
    await runChecked('pnpm', ['exec', 'piston', 'db', 'migrate'], appDir)

    await runChecked(
      'pnpm',
      ['exec', 'eslint', '.', '--max-warnings', '0'],
      appDir,
    )
  } finally {
    rmSync(scratchRoot, { recursive: true, force: true })
  }
})
