import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import path from 'node:path'
import { text } from 'node:stream/consumers'

export const fixtures = path.join(import.meta.dirname, '../fixtures')
const library = 'app/models/library'
export const bin = path.join(import.meta.dirname, '../../bin/piston.js')

/** Copies the models without the library, so that tests can change one table. */
export function copyModelsFixture(): string {
  const root = mkdtempSync(path.join(fixtures, 'copy-models-'))

  for (const entry of ['app', 'config', 'package.json', 'tsconfig.json']) {
    cpSync(path.join(fixtures, 'models', entry), path.join(root, entry), {
      recursive: true,
    })
  }

  rmSync(path.join(root, library), { recursive: true })

  return root
}

/** Adds two models that refer to each other. */
export function copyLibrary(root: string): void {
  cpSync(path.join(fixtures, 'models', library), path.join(root, library), {
    recursive: true,
  })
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
  timeout = 25_000,
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  const command = spawn(process.execPath, [bin, ...args], {
    cwd: root,
    env: { ...process.env, NO_COLOR: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout,
  })

  const [stdout, stderr, [status]] = await Promise.all([
    text(command.stdout),
    text(command.stderr),
    once(command, 'close') as Promise<[number | null]>,
  ])

  return { status, stdout: stdout.trim(), stderr: stderr.trim() }
}
