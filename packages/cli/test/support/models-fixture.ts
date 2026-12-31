import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import path from 'node:path'
import { text } from 'node:stream/consumers'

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

/** Runs beside the test, so that a server in the same process keeps working. */
export async function runPiston(
  root: string,
  args: readonly string[],
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  const command = spawn(process.execPath, [bin, ...args], {
    cwd: root,
    env: { ...process.env, NO_COLOR: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 12_000,
  })

  const [stdout, stderr, [status]] = await Promise.all([
    text(command.stdout),
    text(command.stderr),
    once(command, 'close') as Promise<[number | null]>,
  ])

  return { status, stdout: stdout.trim(), stderr: stderr.trim() }
}
