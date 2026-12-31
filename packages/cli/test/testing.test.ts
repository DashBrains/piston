import { spawn } from 'node:child_process'
import { once, EventEmitter } from 'node:events'
import {
  cpSync,
  globSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { createBuilder } from 'vite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createVitest } from 'vitest/node'
import { piston } from '../src/vite/index.js'
import { bin, fixtures, runPiston } from './support/models-fixture.js'

let root = ''

beforeEach(() => {
  root = mkdtempSync(path.join(fixtures, 'copy-testing-'))

  cpSync(path.join(fixtures, 'testing'), root, {
    recursive: true,
    filter: (file) => path.basename(file) !== '.piston',
  })
})

afterEach(() => {
  rmSync(root, { recursive: true })
})

test('piston forwards Vitest file and name filters, help and failures', async () => {
  expect(
    await runPiston(root, ['test', 'factory_test.ts', '-t', 'existing parent']),
  ).toMatchObject({
    status: 0,
    stdout: expect.stringContaining('1 passed | 1 skipped'),
  })

  expect(await runPiston(root, ['test', '--help'])).toMatchObject({
    status: 0,
    stdout: expect.stringMatching(/vitest\/\d+\.\d+\.\d+/),
  })

  writeFileSync(
    path.join(root, 'test/factories/post_factory.ts'),
    'export const WrongFactory = 1\n',
  )

  expect(await runPiston(root, ['test', 'factory_test.ts'])).toMatchObject({
    status: 1,
    stderr: expect.stringContaining(
      'test/factories/post_factory.ts must export a factory named PostFactory',
    ),
  })
})

test.each(['SIGINT', 'SIGTERM'] as const)(
  'piston test passes %s on and leaves no process behind',
  async (signal) => {
    const command = spawn(process.execPath, [bin, 'test', '--watch'], {
      cwd: root,
      env: { ...process.env, CI: '' },
      stdio: ['ignore', 'pipe', 'ignore'],
    })

    let output = ''

    await new Promise<void>((resolve) => {
      command.stdout.on('data', (chunk) => {
        output += String(chunk)

        if (output.includes('Waiting for file changes')) resolve()
      })
    })

    command.kill(signal)

    // Vitest shares the output, so it closes only after Vitest is gone too.
    const [status, endedBy] = await once(command, 'close')

    expect(status).toBeGreaterThan(0)
    expect(endedBy).toBeNull()
  },
)

test('piston tells an application without Vitest what to install', async () => {
  const application = mkdtempSync(
    path.resolve(import.meta.dirname, '../../../.piston-no-vitest-'),
  )

  writeFileSync(
    path.join(application, 'package.json'),
    '{ "dependencies": { "@pistonjs/core": "workspace:*" } }',
  )

  vi.stubEnv('NODE_PATH', undefined)

  try {
    expect(await runPiston(application, ['test'])).toMatchObject({
      status: 1,
      stderr: 'Install vitest as a development dependency to run piston test.',
    })
  } finally {
    vi.unstubAllEnvs()
    rmSync(application, { recursive: true })
  }
})

test('a production build excludes factories even after running tests', async () => {
  expect(await runPiston(root, ['test', 'factory_test.ts'])).toMatchObject({
    status: 0,
  })

  writeFileSync(
    path.join(root, 'test/factories/bad-name.ts'),
    'throw new Error("Factory code reached the Worker")\n',
  )

  const builder = await createBuilder({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [piston()],
  })

  await builder.buildApp()

  const names = readFileSync(path.join(root, '.piston/names.ts'), 'utf8')
  expect(names).not.toMatch(/PostFactory|@pistonjs\/cli\/testing/)

  const scripts = globSync('.cloudflare/output/v1/workers/default/**/*.js', {
    cwd: root,
  })

  expect(scripts.length).toBeGreaterThan(0)

  for (const script of scripts) {
    const code = readFileSync(path.join(root, script), 'utf8')

    expect(code).not.toMatch(
      /PostFactory|Default body|Factory code reached the Worker/,
    )
  }
})

test(
  'watch mode reruns with edited, added and removed migrations',
  { timeout: 60_000 },
  async () => {
    const original = path.join(
      root,
      'db/migrate/20261231000000_create_posts.sql',
    )

    const extra = path.join(root, 'db/migrate/20261231000002_another_post.sql')
    const sql = readFileSync(original, 'utf8')

    writeFileSync(
      path.join(root, 'test/watch_test.ts'),
      `
    import { test } from 'vitest'
    test('reports the migration rows', async () => {
      console.log((await Post.order('id')).map(({ title }) => title).join(', '))
    })
  `,
    )

    const runs = new EventEmitter()
    let titles = ''

    const vitest = await createVitest({
      root,
      watch: true,
      reporters: [
        {
          onUserConsoleLog(log) {
            titles = log.content.trim()
          },
          onTestRunEnd() {
            runs.emit('finished', titles)
            titles = ''
          },
        },
      ],
    })

    function nextRun() {
      return once(runs, 'finished', { signal: AbortSignal.timeout(15_000) })
    }

    try {
      const initial = nextRun()
      await vitest.start(['watch_test.ts'])
      expect(await initial).toEqual(['From migration'])

      const edited = nextRun()
      writeFileSync(original, sql.replace('From migration', 'Edited migration'))
      expect(await edited).toEqual(['Edited migration'])

      const added = nextRun()

      writeFileSync(
        extra,
        "INSERT INTO posts (title, created_at, updated_at) VALUES ('New migration', 0, 0);\n",
      )

      expect(await added).toEqual(['Edited migration, New migration'])

      const removed = nextRun()
      rmSync(extra)
      expect(await removed).toEqual(['Edited migration'])
    } finally {
      await vitest.close()
    }
  },
)
