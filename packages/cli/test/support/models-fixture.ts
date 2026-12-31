import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import path from 'node:path'

export const fixtures = path.join(import.meta.dirname, '../fixtures')
const bin = path.join(import.meta.dirname, '../../bin/piston.js')

export function copyModelsFixture(): string {
  const root = mkdtempSync(path.join(fixtures, 'copy-models-'))

  for (const entry of ['app', 'config', 'package.json', 'tsconfig.json']) {
    cpSync(path.join(fixtures, 'models', entry), path.join(root, entry), {
      recursive: true,
    })
  }

  return root
}

export function copyCoreApplication(root: string): void {
  for (const entry of ['app', 'config', 'package.json']) {
    cpSync(path.join(fixtures, 'app', entry), path.join(root, entry), {
      recursive: true,
    })
  }

  rmSync(path.join(root, 'app/controllers/posts_controller.ts'))
}

export function runPiston(
  root: string,
  args: readonly string[],
): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [bin, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
    timeout: 12_000,
  })

  if (result.error) throw result.error

  return {
    status: result.status,
    stdout: result.stdout.trim(),
    stderr: result.stderr.trim(),
  }
}
