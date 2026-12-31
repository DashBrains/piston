import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Writable } from 'node:stream'
import { afterEach, describe, expect, test } from 'vitest'
import { type CommandOptions, type CommandResult } from '../src/exec.js'
import { run } from '../src/index.js'
import { type PistonDependencies } from '../src/local.js'
import { type ReleaseVersions, readVersions } from '../src/versions.js'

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

function createBufferStream(): {
  stream: NodeJS.WritableStream
  output: () => string
} {
  let content = ''

  const stream = new Writable({
    write(chunk, _encoding, callback) {
      content += String(chunk)
      callback()
    },
  })

  return { stream, output: () => content }
}

interface RecordedCommand {
  readonly command: string
  readonly args: readonly string[]
  readonly options: CommandOptions
}

function createFakeRunner(
  handler?: (
    command: string,
    args: readonly string[],
    options: CommandOptions,
  ) => CommandResult,
): {
  readonly calls: RecordedCommand[]
  readonly runCommand: (
    command: string,
    args: readonly string[],
    options: CommandOptions,
  ) => Promise<CommandResult>
} {
  const calls: RecordedCommand[] = []

  return {
    calls,
    async runCommand(command, args, options) {
      calls.push({ command, args, options })

      if (handler !== undefined) return handler(command, args, options)

      return { exitCode: 0, stderr: '' }
    },
  }
}

async function fakePackLocal(
  _workspaceRoot: string,
  targetDir: string,
  version: string,
): Promise<PistonDependencies> {
  const dir = path.join(targetDir, '.piston-local')
  mkdirSync(dir, { recursive: true })

  for (const name of ['core', 'database', 'cli']) {
    writeFileSync(path.join(dir, `pistonjs-${name}-${version}.tgz`), '')
  }

  return {
    core: `file:./.piston-local/pistonjs-core-${version}.tgz`,
    database: `file:./.piston-local/pistonjs-database-${version}.tgz`,
    cli: `file:./.piston-local/pistonjs-cli-${version}.tgz`,
  }
}

function listFiles(root: string, base: string = root): string[] {
  const entries = readdirSync(root, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )

  const files: string[] = []

  for (const entry of entries) {
    const full = path.join(root, entry.name)

    if (entry.isDirectory()) {
      files.push(...listFiles(full, base))
    } else {
      files.push(path.relative(base, full).split(path.sep).join('/'))
    }
  }

  return files
}

const publishedVersions: ReleaseVersions = {
  piston: '0.2.0',
  peers: {
    hono: '^5.0.5',
    zod: '^4.6.7',
    'drizzle-orm': '^0.45.4',
    vite: '^8.4.5',
    vitest: '^5.1.2',
    typescript: '^6.0.3',
    eslint: '^10.17.0',
    '@eslint/js': '^10.0.1',
    'typescript-eslint': '^8.77.0',
  },
}

describe('create-piston', () => {
  test('creates all starter files with a home page and no /health route', async () => {
    const cwd = makeTempDir()
    const stdout = createBufferStream()
    const stderr = createBufferStream()
    const runner = createFakeRunner()

    const code = await run(['my-app', '--yes', '--no-install', '--no-git'], {
      cwd,
      env: {},
      stdout: stdout.stream,
      stderr: stderr.stream,
      isTTY: false,
      runCommand: runner.runCommand,
      packLocal: fakePackLocal,
    })

    expect(code).toBe(0)
    expect(stderr.output()).toBe('')

    const appDir = path.join(cwd, 'my-app')

    expect(listFiles(appDir)).toEqual([
      '.gitignore',
      '.piston-local/pistonjs-cli-0.0.0.tgz',
      '.piston-local/pistonjs-core-0.0.0.tgz',
      '.piston-local/pistonjs-database-0.0.0.tgz',
      'app/controllers/application_controller.ts',
      'app/controllers/home_controller.ts',
      'app/models/application_model.ts',
      'app/views/application_layout.tsx',
      'app/views/home/index.tsx',
      'config/routes.ts',
      'db/seeds.ts',
      'package.json',
      'test/controllers/home_controller_test.ts',
      'tsconfig.json',
      'vite.config.ts',
      'vitest.config.ts',
    ])

    const manifest = JSON.parse(
      readFileSync(path.join(appDir, 'package.json'), 'utf8'),
    ) as {
      name: string
      scripts: Record<string, string>
      dependencies: Record<string, string>
      devDependencies: Record<string, string>
    }

    const expectedPeers = readVersions().peers

    expect(manifest.name).toBe('my-app')

    expect(manifest.scripts).toEqual({
      dev: 'piston dev',
      build: 'vite build',
      preview: 'vite preview',
      test: 'piston test',
      typecheck: 'tsc --noEmit',
      routes: 'piston routes',
      'db:migrate': 'piston db migrate',
      'db:seed': 'piston db seed',
      'db:reset': 'piston db reset',
    })

    expect(manifest.dependencies).toEqual({
      '@pistonjs/core': 'file:./.piston-local/pistonjs-core-0.0.0.tgz',
      '@pistonjs/database': 'file:./.piston-local/pistonjs-database-0.0.0.tgz',
      'drizzle-orm': expectedPeers['drizzle-orm'],
      hono: expectedPeers.hono,
      zod: expectedPeers.zod,
    })

    expect(manifest.devDependencies).toEqual({
      '@pistonjs/cli': 'file:./.piston-local/pistonjs-cli-0.0.0.tgz',
      typescript: expectedPeers.typescript,
      vite: expectedPeers.vite,
      vitest: expectedPeers.vitest,
    })

    expect(readFileSync(path.join(appDir, 'config/routes.ts'), 'utf8')).toBe(
      "export default routes((r) => {\n  r.root(HomeController, 'index')\n})\n",
    )

    expect(
      readFileSync(path.join(appDir, 'app/views/home/index.tsx'), 'utf8'),
    ).toContain('https://piston-henna.vercel.app/docs')

    expect(readFileSync(path.join(appDir, '.gitignore'), 'utf8')).toContain(
      '.piston-local/',
    )

    expect(runner.calls).toEqual([])
    expect(stdout.output()).toContain('cd my-app')
    expect(stdout.output()).toContain('npm install')
    expect(stdout.output()).toContain('npm run dev')
    expect(stdout.output()).toContain('npm test')
  })

  test('writes published version ranges when released', async () => {
    const cwd = makeTempDir()
    const stdout = createBufferStream()
    const stderr = createBufferStream()

    const code = await run(['blog', '--yes', '--no-install', '--no-git'], {
      cwd,
      env: {},
      stdout: stdout.stream,
      stderr: stderr.stream,
      isTTY: false,
      versions: publishedVersions,
      localWorkspace: null,
    })

    expect(code).toBe(0)

    const appDir = path.join(cwd, 'blog')

    const manifest = JSON.parse(
      readFileSync(path.join(appDir, 'package.json'), 'utf8'),
    ) as {
      dependencies: Record<string, string>
      devDependencies: Record<string, string>
    }

    expect(manifest.dependencies['@pistonjs/core']).toBe('^0.2.0')
    expect(manifest.dependencies['@pistonjs/database']).toBe('^0.2.0')
    expect(manifest.devDependencies['@pistonjs/cli']).toBe('^0.2.0')
    expect(existsSync(path.join(appDir, '.piston-local'))).toBe(false)

    expect(readFileSync(path.join(appDir, '.gitignore'), 'utf8')).not.toContain(
      '.piston-local/',
    )
  })

  test('adds ESLint config and script when --eslint is passed without prompting', async () => {
    const cwd = makeTempDir()
    const stdout = createBufferStream()
    const stderr = createBufferStream()
    const questions: string[] = []

    const code = await run(['linted', '--eslint', '--no-install', '--no-git'], {
      cwd,
      env: {},
      stdout: stdout.stream,
      stderr: stderr.stream,
      isTTY: true,
      prompt: async (question) => {
        questions.push(question)

        return 'n'
      },
      versions: publishedVersions,
      localWorkspace: null,
    })

    expect(code).toBe(0)
    expect(questions).toEqual([])

    const appDir = path.join(cwd, 'linted')

    const eslintConfig = readFileSync(
      path.join(appDir, 'eslint.config.mjs'),
      'utf8',
    )

    expect(eslintConfig).toContain("import js from '@eslint/js'")
    expect(eslintConfig).toContain("import tseslint from 'typescript-eslint'")
    expect(eslintConfig).toContain("'no-undef': 'off'")
    expect(eslintConfig).toContain('react/jsx-no-undef')

    const manifest = JSON.parse(
      readFileSync(path.join(appDir, 'package.json'), 'utf8'),
    ) as {
      scripts: Record<string, string>
      devDependencies: Record<string, string>
    }

    expect(manifest.scripts.lint).toBe('eslint .')
    expect(manifest.devDependencies['@eslint/js']).toBe('^10.0.1')
    expect(manifest.devDependencies.eslint).toBe('^10.17.0')
    expect(manifest.devDependencies['typescript-eslint']).toBe('^8.77.0')
    expect(stdout.output()).toContain('npm run lint')
  })

  test('prompts for ESLint in a terminal and defaults to no', async () => {
    const cwd = makeTempDir()
    const questions: string[] = []

    const defaultNo = await run(['app-default', '--no-install', '--no-git'], {
      cwd,
      env: {},
      stdout: createBufferStream().stream,
      stderr: createBufferStream().stream,
      isTTY: true,
      prompt: async (question) => {
        questions.push(question)

        return ''
      },
      versions: publishedVersions,
      localWorkspace: null,
    })

    expect(defaultNo).toBe(0)
    expect(questions).toEqual(['Add ESLint? (y/N) '])

    expect(existsSync(path.join(cwd, 'app-default/eslint.config.mjs'))).toBe(
      false,
    )

    const optIn = await run(['app-yes', '--no-install', '--no-git'], {
      cwd,
      env: {},
      stdout: createBufferStream().stream,
      stderr: createBufferStream().stream,
      isTTY: true,
      prompt: async () => 'y',
      versions: publishedVersions,
      localWorkspace: null,
    })

    expect(optIn).toBe(0)
    expect(existsSync(path.join(cwd, 'app-yes/eslint.config.mjs'))).toBe(true)
  })

  test('detects package manager from user agent and respects --pm', async () => {
    const cwd = makeTempDir()
    const stdout = createBufferStream()
    const runner = createFakeRunner()

    const pnpmCode = await run(['pnpm-app', '--yes'], {
      cwd,
      env: { npm_config_user_agent: 'pnpm/12.14.0 npm/? node/v24.0.0' },
      stdout: stdout.stream,
      stderr: createBufferStream().stream,
      isTTY: false,
      runCommand: runner.runCommand,
      versions: publishedVersions,
      localWorkspace: null,
      inheritInstallStdio: false,
    })

    expect(pnpmCode).toBe(0)

    expect(runner.calls.map(({ command, args }) => [command, ...args])).toEqual(
      [
        ['git', 'init'],
        ['pnpm', 'install'],
      ],
    )

    expect(stdout.output()).toContain('pnpm dev')
    expect(stdout.output()).toContain('pnpm test')
    expect(stdout.output()).not.toContain('pnpm install\n')

    expect(existsSync(path.join(cwd, 'pnpm-app/pnpm-workspace.yaml'))).toBe(
      true,
    )

    const bunStdout = createBufferStream()
    const bunRunner = createFakeRunner()

    const bunCode = await run(['bun-app', '--yes', '--pm', 'bun', '--no-git'], {
      cwd,
      env: { npm_config_user_agent: 'pnpm/12.14.0 npm/? node/v24.0.0' },
      stdout: bunStdout.stream,
      stderr: createBufferStream().stream,
      isTTY: false,
      runCommand: bunRunner.runCommand,
      versions: publishedVersions,
      localWorkspace: null,
      inheritInstallStdio: false,
    })

    expect(bunCode).toBe(0)
    expect(bunRunner.calls.map(({ command }) => command)).toEqual(['bun'])
    expect(bunStdout.output()).toContain('bun run dev')
    expect(bunStdout.output()).toContain('bun run test')

    expect(existsSync(path.join(cwd, 'bun-app/pnpm-workspace.yaml'))).toBe(
      false,
    )
  })

  test('normalizes uppercase and scoped names and allows an empty directory', async () => {
    const cwd = makeTempDir()

    const upperCode = await run(
      ['MyApp', '--yes', '--no-install', '--no-git'],
      {
        cwd,
        env: {},
        stdout: createBufferStream().stream,
        stderr: createBufferStream().stream,
        isTTY: false,
        versions: publishedVersions,
        localWorkspace: null,
      },
    )

    expect(upperCode).toBe(0)

    const upperManifest = JSON.parse(
      readFileSync(path.join(cwd, 'MyApp/package.json'), 'utf8'),
    ) as { name: string }

    expect(upperManifest.name).toBe('myapp')

    const scopedCode = await run(
      ['@acme/blog', '--yes', '--no-install', '--no-git'],
      {
        cwd,
        env: {},
        stdout: createBufferStream().stream,
        stderr: createBufferStream().stream,
        isTTY: false,
        versions: publishedVersions,
        localWorkspace: null,
      },
    )

    expect(scopedCode).toBe(0)

    const scopedManifest = JSON.parse(
      readFileSync(path.join(cwd, '@acme/blog/package.json'), 'utf8'),
    ) as { name: string }

    expect(scopedManifest.name).toBe('@acme/blog')

    const emptyDir = path.join(cwd, 'existing-empty')
    mkdirSync(emptyDir)
    const dotStdout = createBufferStream()

    const dotCode = await run(['.', '--yes', '--no-install', '--no-git'], {
      cwd: emptyDir,
      env: {},
      stdout: dotStdout.stream,
      stderr: createBufferStream().stream,
      isTTY: false,
      versions: publishedVersions,
      localWorkspace: null,
    })

    expect(dotCode).toBe(0)
    expect(dotStdout.output()).not.toContain('cd .')

    const dotManifest = JSON.parse(
      readFileSync(path.join(emptyDir, 'package.json'), 'utf8'),
    ) as { name: string }

    expect(dotManifest.name).toBe('existing-empty')
  })

  test('refuses non-empty directories, files, bad names, unknown --pm and --force', async () => {
    const cwd = makeTempDir()
    const existingDir = path.join(cwd, 'taken')
    mkdirSync(existingDir)
    writeFileSync(path.join(existingDir, 'notes.txt'), 'keep me\n')

    const nonEmptyErr = createBufferStream()

    expect(
      await run(['taken', '--yes', '--no-install', '--no-git'], {
        cwd,
        stderr: nonEmptyErr.stream,
        stdout: createBufferStream().stream,
        versions: publishedVersions,
        localWorkspace: null,
      }),
    ).toBe(1)

    expect(nonEmptyErr.output()).toContain('is not empty')

    expect(readFileSync(path.join(existingDir, 'notes.txt'), 'utf8')).toBe(
      'keep me\n',
    )

    const fileTarget = path.join(cwd, 'plain-file')
    writeFileSync(fileTarget, 'hello\n')
    const fileErr = createBufferStream()

    expect(
      await run(['plain-file', '--yes', '--no-install', '--no-git'], {
        cwd,
        stderr: fileErr.stream,
        stdout: createBufferStream().stream,
        versions: publishedVersions,
        localWorkspace: null,
      }),
    ).toBe(1)

    expect(fileErr.output()).toContain('is a file, not a directory')

    for (const badName of [
      '',
      '.hidden',
      '_private',
      'my app',
      'node_modules',
      '..',
    ]) {
      const err = createBufferStream()

      expect(
        await run([badName, '--yes', '--no-install', '--no-git'], {
          cwd,
          stderr: err.stream,
          stdout: createBufferStream().stream,
          versions: publishedVersions,
          localWorkspace: null,
        }),
      ).toBe(1)

      expect(err.output().length).toBeGreaterThan(0)
    }

    const pmErr = createBufferStream()

    expect(
      await run(
        ['fresh', '--pm', 'cargo', '--yes', '--no-install', '--no-git'],
        {
          cwd,
          stderr: pmErr.stream,
          stdout: createBufferStream().stream,
          versions: publishedVersions,
          localWorkspace: null,
        },
      ),
    ).toBe(1)

    expect(pmErr.output()).toContain('Unknown package manager "cargo"')
    expect(existsSync(path.join(cwd, 'fresh'))).toBe(false)

    const forceErr = createBufferStream()

    expect(
      await run(['fresh', '--force', '--yes'], {
        cwd,
        stderr: forceErr.stream,
        stdout: createBufferStream().stream,
        versions: publishedVersions,
        localWorkspace: null,
      }),
    ).toBe(2)

    expect(forceErr.output()).toContain('--force')
    expect(existsSync(path.join(cwd, 'fresh'))).toBe(false)
  })

  test('removes partial files when scaffolding fails and reports what remains on install failure', async () => {
    const cwd = makeTempDir()
    const packErr = createBufferStream()

    const packCode = await run(
      ['broken-pack', '--yes', '--no-install', '--no-git'],
      {
        cwd,
        stdout: createBufferStream().stream,
        stderr: packErr.stream,
        packLocal: async (_workspace, targetDir) => {
          mkdirSync(path.join(targetDir, '.piston-local'), { recursive: true })
          writeFileSync(path.join(targetDir, '.piston-local/partial.tgz'), '')

          throw new Error('Failed to pack @pistonjs/core.')
        },
      },
    )

    expect(packCode).toBe(1)
    expect(packErr.output()).toContain('Removed partial files')
    expect(existsSync(path.join(cwd, 'broken-pack'))).toBe(false)

    const installErr = createBufferStream()

    const failingRunner = createFakeRunner(() => ({
      exitCode: 1,
      stderr: 'ENOTFOUND registry.npmjs.org',
    }))

    const installCode = await run(
      ['offline-app', '--yes', '--no-git', '--pm', 'pnpm'],
      {
        cwd,
        stdout: createBufferStream().stream,
        stderr: installErr.stream,
        runCommand: failingRunner.runCommand,
        versions: publishedVersions,
        localWorkspace: null,
        inheritInstallStdio: false,
      },
    )

    expect(installCode).toBe(1)
    expect(installErr.output()).toContain('pnpm install')
    expect(installErr.output()).toContain('offline-app')
    expect(existsSync(path.join(cwd, 'offline-app/package.json'))).toBe(true)

    const missingPmErr = createBufferStream()

    const missingRunner = createFakeRunner(() => ({
      exitCode: null,
      stderr: 'spawn pnpm ENOENT',
      errorCode: 'ENOENT',
    }))

    const missingCode = await run(
      ['no-pm-app', '--yes', '--no-git', '--pm', 'pnpm'],
      {
        cwd,
        stdout: createBufferStream().stream,
        stderr: missingPmErr.stream,
        runCommand: missingRunner.runCommand,
        versions: publishedVersions,
        localWorkspace: null,
        inheritInstallStdio: false,
      },
    )

    expect(missingCode).toBe(1)
    expect(missingPmErr.output()).toContain('command not found')
    expect(missingPmErr.output()).toContain('no-pm-app')
  })

  test('fails before writing if local workspace packages are not built', async () => {
    const cwd = makeTempDir()
    const fakeRepo = makeTempDir()

    for (const pkg of ['core', 'database', 'cli']) {
      mkdirSync(path.join(fakeRepo, 'packages', pkg), { recursive: true })
      writeFileSync(path.join(fakeRepo, 'packages', pkg, 'package.json'), '{}')
    }

    const stderr = createBufferStream()

    const code = await run(
      ['unbuilt-app', '--yes', '--no-install', '--no-git'],
      {
        cwd,
        stdout: createBufferStream().stream,
        stderr: stderr.stream,
        localWorkspace: fakeRepo,
      },
    )

    expect(code).toBe(1)
    expect(stderr.output()).toContain('pnpm build:packages')
    expect(existsSync(path.join(cwd, 'unbuilt-app'))).toBe(false)
  })

  test('prints help and version', async () => {
    const helpOut = createBufferStream()
    expect(await run(['--help'], { stdout: helpOut.stream })).toBe(0)
    expect(helpOut.output()).toContain('Usage: create-piston')
    expect(helpOut.output()).not.toContain('--force')

    const versionOut = createBufferStream()

    expect(
      await run(['--version'], {
        stdout: versionOut.stream,
        versions: publishedVersions,
      }),
    ).toBe(0)

    expect(versionOut.output()).toBe('0.2.0\n')
  })

  test('prompts for directory in a terminal and requires it without one', async () => {
    const cwd = makeTempDir()
    const questions: string[] = []
    const answers = ['', '']

    const ttyCode = await run(['--no-install', '--no-git'], {
      cwd,
      env: {},
      stdout: createBufferStream().stream,
      stderr: createBufferStream().stream,
      isTTY: true,
      prompt: async (question) => {
        questions.push(question)

        return answers.shift() ?? ''
      },
      versions: publishedVersions,
      localWorkspace: null,
    })

    expect(ttyCode).toBe(0)

    expect(questions).toEqual([
      'Application directory (my-app): ',
      'Add ESLint? (y/N) ',
    ])

    expect(existsSync(path.join(cwd, 'my-app/package.json'))).toBe(true)

    const nonTtyErr = createBufferStream()

    expect(
      await run(['--yes', '--no-install', '--no-git'], {
        cwd,
        env: {},
        stdout: createBufferStream().stream,
        stderr: nonTtyErr.stream,
        isTTY: false,
        versions: publishedVersions,
        localWorkspace: null,
      }),
    ).toBe(1)

    expect(nonTtyErr.output()).toContain('Missing application directory')
  })

  test('cleans written entries inside a pre-existing empty directory on failure', async () => {
    const cwd = makeTempDir()
    const emptyDir = path.join(cwd, 'pre-existing')
    mkdirSync(emptyDir)

    const stderr = createBufferStream()

    const code = await run(['.', '--yes', '--no-install', '--no-git'], {
      cwd: emptyDir,
      stdout: createBufferStream().stream,
      stderr: stderr.stream,
      packLocal: async (_workspace, targetDir) => {
        mkdirSync(path.join(targetDir, '.piston-local'), { recursive: true })
        writeFileSync(path.join(targetDir, '.piston-local/partial.tgz'), '')

        throw new Error('Failed to pack @pistonjs/core.')
      },
    })

    expect(code).toBe(1)
    expect(stderr.output()).toContain('Removed partial files')
    expect(existsSync(emptyDir)).toBe(true)
    expect(readdirSync(emptyDir)).toEqual([])
  })
})
