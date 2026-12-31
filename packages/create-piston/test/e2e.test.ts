import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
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

test('a new application passes its own scripts outside the workspace, also with a model', async () => {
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

    expect(existsSync(path.join(appDir, 'app/jobs/application_job.ts'))).toBe(
      true,
    )

    expect(existsSync(path.join(appDir, 'eslint.config.mjs'))).toBe(true)

    const run = (...args: readonly string[]) => runChecked('pnpm', args, appDir)

    // First, as in a fresh clone where nothing has been generated yet.
    await run('typecheck')
    await run('test')
    await run('lint', '--max-warnings', '0')
    await run('build')
    expect((await run('routes')).stdout).toContain('HomeController#index')

    await run(
      'exec',
      'piston',
      'generate',
      'model',
      'Post',
      'title:string:required',
    )

    await run(
      'exec',
      'piston',
      'generate',
      'job',
      'FetchFeed',
      'feedId:integer:required',
      'url:string:max=500',
    )

    await writeFile(
      path.join(appDir, 'db/seeds.ts'),
      "await Post.create({ title: 'First post' })\n",
    )

    await run('db:migrate')
    await run('db:seed')
    await run('db:reset')
    await run('test')
    await run('typecheck')
    await run('lint', '--max-warnings', '0')
  } finally {
    rmSync(scratchRoot, { recursive: true, force: true })
  }
})
