import { execFile } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough, Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterEach, describe, expect, test } from 'vitest'
import { type CommandOptions, type CommandResult } from '../src/exec.js'
import { run } from '../src/index.js'
import { readVersions } from '../src/versions.js'

const execFileAsync = promisify(execFile)

const binPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../bin/create-piston.js',
)

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()

    if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  }
})

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'create-piston-unit-'))
  tempDirs.push(dir)

  return dir
}

type FakeHandler = (
  command: string,
  args: readonly string[],
  options: CommandOptions,
) => CommandResult | undefined

async function runCli(
  args: readonly string[],
  options: {
    readonly cwd?: string
    readonly env?: NodeJS.ProcessEnv
    readonly answers?: readonly string[]
    readonly onCommand?: FakeHandler
  } = {},
) {
  const cwd = options.cwd ?? makeTempDir()
  const calls: Array<{ command: string; args: readonly string[] }> = []
  const pending = [...(options.answers ?? [])]
  const isTTY = options.answers !== undefined
  const stdin: PassThrough & { isTTY?: boolean } = new PassThrough()

  if (isTTY) stdin.isTTY = true

  let outText = ''
  let errText = ''

  const stdout: Writable & { isTTY?: boolean } = new Writable({
    write(chunk, _encoding, callback) {
      const text = String(chunk)
      outText += text

      if (isTTY && (text.endsWith(': ') || text.endsWith(') '))) {
        const next = pending.shift()

        if (next !== undefined) queueMicrotask(() => stdin.write(`${next}\n`))
      }

      callback()
    },
  })

  const stderr: Writable & { isTTY?: boolean } = new Writable({
    write(chunk, _encoding, callback) {
      errText += String(chunk)
      callback()
    },
  })

  if (isTTY) {
    stdout.isTTY = true
    stderr.isTTY = true
  }

  const code = await run(args, {
    cwd,
    env: options.env ?? {},
    stdin,
    stdout,
    stderr,
    async runCommand(command, cmdArgs, cmdOpts) {
      calls.push({ command, args: cmdArgs })
      const custom = options.onCommand?.(command, cmdArgs, cmdOpts)

      if (custom !== undefined) return custom

      if (command === 'pnpm' && cmdArgs[0] === 'pack' && cmdArgs[2]) {
        writeFileSync(cmdArgs[2], 'tarball')
      }

      return { exitCode: 0, stderr: '' }
    },
  })

  return { code, cwd, calls, stdout: outText, stderr: errText }
}

describe('create-piston CLI', () => {
  test.each([
    {
      label: '--yes without a folder defaults to my-app',
      args: ['--yes', '--no-install', '--no-git'],
      env: {},
      dir: 'my-app',
      out: ['cd my-app', 'npm install', 'npm run dev', 'npm test'],
      eslint: false,
      pnpmWs: false,
    },
    {
      label: '--eslint adds config and lint script',
      args: ['linted', '--yes', '--eslint', '--no-install', '--no-git'],
      env: {},
      dir: 'linted',
      out: ['npm run lint'],
      eslint: true,
      pnpmWs: false,
    },
    {
      label: 'detects pnpm and writes pnpm-workspace.yaml',
      args: ['pnpm-app', '--yes', '--no-install', '--no-git'],
      env: { npm_config_user_agent: 'pnpm/12.14.0 npm/? node/v24.0.0' },
      dir: 'pnpm-app',
      out: ['pnpm install', 'pnpm dev', 'pnpm test'],
      eslint: false,
      pnpmWs: true,
    },
    {
      label: '--pm overrides detected package manager',
      args: ['bun-app', '--yes', '--pm', 'bun', '--no-install', '--no-git'],
      env: { npm_config_user_agent: 'pnpm/12.14.0 npm/? node/v24.0.0' },
      dir: 'bun-app',
      out: ['bun install', 'bun run dev', 'bun run test'],
      eslint: false,
      pnpmWs: false,
    },
    {
      label: 'quotes paths with spaces in printed commands',
      args: ['my folder/my-app', '--yes', '--no-install', '--no-git'],
      env: {},
      dir: 'my folder/my-app',
      out: ['cd "my folder/my-app"'],
      eslint: false,
      pnpmWs: false,
    },
  ])('$label', async (row) => {
    const res = await runCli(row.args, { env: row.env })
    expect(res.code).toBe(0)
    expect(res.stderr).toBe('')

    const appDir = path.join(res.cwd, row.dir)
    expect(existsSync(path.join(appDir, 'package.json'))).toBe(true)

    expect(
      existsSync(path.join(appDir, '.piston-local/pistonjs-core-0.0.0.tgz')),
    ).toBe(true)

    expect(
      existsSync(path.join(appDir, '.piston-local/pistonjs-jobs-0.0.0.tgz')),
    ).toBe(true)

    expect(
      existsSync(path.join(appDir, '.piston-local/pistonjs-objects-0.0.0.tgz')),
    ).toBe(true)

    expect(
      existsSync(path.join(appDir, '.piston-local/pistonjs-storage-0.0.0.tgz')),
    ).toBe(true)

    expect(existsSync(path.join(appDir, 'app/jobs/application_job.ts'))).toBe(
      true,
    )

    expect(
      existsSync(path.join(appDir, 'app/objects/application_object.ts')),
    ).toBe(true)

    expect(existsSync(path.join(appDir, 'eslint.config.mjs'))).toBe(row.eslint)

    expect(existsSync(path.join(appDir, 'pnpm-workspace.yaml'))).toBe(
      row.pnpmWs,
    )

    const devVars = readFileSync(path.join(appDir, '.dev.vars'), 'utf8')
    const match = /^SECRET_KEY=([0-9a-f]{64})\n$/.exec(devVars)
    expect(match).not.toBeNull()
    expect(res.stdout + res.stderr).not.toContain(match?.[1] ?? '')

    if (process.platform !== 'win32') {
      expect(statSync(path.join(appDir, '.dev.vars')).mode & 0o777).toBe(0o600)
    }

    const example = readFileSync(path.join(appDir, '.dev.vars.example'), 'utf8')
    expect(example).toContain('openssl rand -hex 32')
    expect(example).toContain('SECRET_KEY=')

    const cloudflareConfig = readFileSync(
      path.join(appDir, 'cloudflare.config.ts'),
      'utf8',
    )

    expect(cloudflareConfig).toContain('SECRET_KEY: bindings.secret()')

    for (const text of row.out) expect(res.stdout).toContain(text)
  })

  test('generates a distinct random SECRET_KEY per app and derives a valid Worker name', async () => {
    const first = await runCli([
      '@acme/my_app.v2',
      '--yes',
      '--no-install',
      '--no-git',
    ])

    const second = await runCli([
      'other-app',
      '--yes',
      '--no-install',
      '--no-git',
    ])

    expect(first.code).toBe(0)
    expect(second.code).toBe(0)

    const firstConfig = readFileSync(
      path.join(first.cwd, '@acme/my_app.v2/cloudflare.config.ts'),
      'utf8',
    )

    expect(firstConfig).toContain("name: 'acme-my-app-v2'")

    const firstVars = readFileSync(
      path.join(first.cwd, '@acme/my_app.v2/.dev.vars'),
      'utf8',
    )

    const secondVars = readFileSync(
      path.join(second.cwd, 'other-app/.dev.vars'),
      'utf8',
    )

    expect(firstVars).toMatch(/^SECRET_KEY=[0-9a-f]{64}\n$/)
    expect(secondVars).toMatch(/^SECRET_KEY=[0-9a-f]{64}\n$/)
    expect(firstVars).not.toBe(secondVars)
  })

  test.each([
    [['--help'], 0, 'Usage: create-piston', ''],
    [['--version'], 0, `${readVersions().piston}\n`, ''],
    [['fresh', '--force', '--yes'], 2, '', '--force'],
    [['one', 'two', '--yes'], 2, '', 'Unexpected extra argument'],
    [['fresh', '--pm', 'cargo', '--yes'], 1, '', 'Unknown package manager'],
  ])('handles %j with exit code %i', async (args, code, out, err) => {
    const res = await runCli(args)
    expect(res.code).toBe(code)

    if (out.length > 0) expect(res.stdout).toContain(out)
    if (err.length > 0) expect(res.stderr).toContain(err)
  })

  test('leaves a parent pnpm workspace and Git repository alone, also through a link', async () => {
    const root = makeTempDir()

    writeFileSync(
      path.join(root, 'pnpm-workspace.yaml'),
      'packages:\n  - apps/*\n',
    )

    mkdirSync(path.join(root, '.git'))
    const appsDir = path.join(root, 'apps')
    mkdirSync(appsDir)
    const linked = path.join(makeTempDir(), 'linked')
    symlinkSync(appsDir, linked)

    const res = await runCli(['web', '--yes', '--pm', 'pnpm'], { cwd: linked })
    expect(res.code).toBe(0)

    expect(existsSync(path.join(appsDir, 'web/pnpm-workspace.yaml'))).toBe(
      false,
    )

    expect(res.stdout).toContain('allowBuilds:')
    expect(res.stdout).toContain('esbuild: true')
    expect(res.stdout).toContain('workerd: true')
    expect(res.stdout).toContain('inside a Git repository')

    const nonPack = res.calls.filter(
      (call) => !(call.command === 'pnpm' && call.args[0] === 'pack'),
    )

    expect(nonPack).toEqual([])
    expect(res.stdout).toContain('  pnpm install\n')
  })

  test('reports install failures and exits 130 with resume instructions on Ctrl+C', async () => {
    const sigint = await runCli(
      ['my folder/ctrlc-app', '--yes', '--no-git', '--pm', 'npm'],
      {
        onCommand: (cmd) =>
          cmd === 'npm'
            ? { exitCode: 0, signal: 'SIGINT', stderr: '' }
            : undefined,
      },
    )

    expect(sigint.code).toBe(130)
    expect(sigint.stderr).toContain('cd "my folder/ctrlc-app" && npm install')

    const missing = await runCli(
      ['no-pm', '--yes', '--no-git', '--pm', 'pnpm'],
      {
        onCommand: (cmd, args) =>
          cmd === 'pnpm' && args[0] === 'install'
            ? { exitCode: null, errorCode: 'ENOENT', stderr: 'ENOENT' }
            : undefined,
      },
    )

    expect(missing.code).toBe(1)
    expect(missing.stderr).toContain('command not found')
    expect(missing.stderr).toContain('cd no-pm && npm install')
  })

  test('prompts in a TTY and detects non-TTY in a real child process', async () => {
    const res = await runCli(['--no-install', '--no-git'], {
      answers: ['', 'y'],
    })

    expect(res.code).toBe(0)
    expect(res.stdout).toContain('Application directory (my-app):')
    expect(res.stdout).toContain('Add ESLint? (y/N)')

    expect(existsSync(path.join(res.cwd, 'my-app/eslint.config.mjs'))).toBe(
      true,
    )

    const badName = await runCli(['--no-install', '--no-git'], {
      answers: ['my app', 'y'],
    })

    expect(badName.code).toBe(1)
    expect(badName.stderr).toContain('Invalid application name "my app"')
    expect(badName.stdout).not.toContain('Add ESLint?')

    const badArgument = await runCli(['my app', '--no-install', '--no-git'], {
      answers: ['y'],
    })

    expect(badArgument.code).toBe(1)
    expect(badArgument.stdout).not.toContain('Add ESLint?')

    const childError = await execFileAsync(
      process.execPath,
      [binPath, '--no-install', '--no-git'],
      { cwd: makeTempDir() },
    ).catch((error: { code: number; stderr: string }) => error)

    expect('code' in childError && childError.code).toBe(1)

    expect('stderr' in childError && childError.stderr).toContain(
      'Missing application directory',
    )
  })
})
