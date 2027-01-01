import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer as createNetServer } from 'node:net'
import path from 'node:path'
import { createBuilder, preview } from 'vite'
import { afterEach, expect, test, vi } from 'vitest'
import { dev } from '../src/commands/dev.js'
import { pendingMigrations } from '../src/migrations/pending.js'
import { piston } from '../src/vite/index.js'
import {
  copyModelsFixture,
  fixtures,
  runPiston,
} from './support/models-fixture.js'

const bin = path.join(import.meta.dirname, '../bin/piston.js')
const tempRoots: string[] = []
const runningProcesses: ChildProcess[] = []

afterEach(async () => {
  for (const child of runningProcesses.splice(0)) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
      await once(child, 'close').catch(() => {})
    }
  }

  for (const dir of tempRoots.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function addViteConfig(root: string): void {
  const pluginPath = path.join(import.meta.dirname, '../dist/vite/index.js')

  writeFileSync(
    path.join(root, 'vite.config.ts'),
    `import { piston } from ${JSON.stringify(pluginPath)}\nexport default { plugins: [piston()] }\n`,
  )
}

function copyFixture(name: string): string {
  const root = mkdtempSync(path.join(fixtures, `copy-dev-${name}-`))
  tempRoots.push(root)

  for (const entry of ['app', 'config', 'package.json', 'tsconfig.json']) {
    const source = path.join(fixtures, name, entry)

    if (existsSync(source)) {
      cpSync(source, path.join(root, entry), { recursive: true })
    }
  }

  addViteConfig(root)

  return root
}

interface StartedDev {
  readonly child: ChildProcess
  readonly url: string
  readonly stdout: () => string
  readonly stderr: () => string
  stop(signal?: NodeJS.Signals): Promise<number | null>
}

async function startDev(
  root: string,
  args: readonly string[] = ['--port', '0'],
): Promise<StartedDev> {
  const child = spawn(process.execPath, [bin, 'dev', ...args], {
    cwd: root,
    env: { ...process.env, NO_COLOR: '1' },
    // Keep stdin open so Vite does not exit on immediate EOF.
    stdio: ['pipe', 'pipe', 'pipe'],
  })

  runningProcesses.push(child)

  let out = ''
  let err = ''

  child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
    out += chunk
  })

  child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
    err += chunk
  })

  let url = ''

  await vi.waitFor(
    () => {
      if (child.exitCode !== null) {
        throw new Error(
          `piston dev exited early with ${child.exitCode}:\n${out}\n${err}`,
        )
      }

      const match = /Local:\s+(https?:\/\/[^\s]+)/.exec(out)

      if (!match?.[1]) throw new Error('Waiting for dev server URL.')

      url = match[1]
    },
    { timeout: 20_000, interval: 100 },
  )

  return {
    child,
    url,
    stdout: () => out,
    stderr: () => err,
    async stop(signal: NodeJS.Signals = 'SIGINT') {
      if (child.exitCode !== null) return child.exitCode

      child.kill(signal)
      const [code] = (await once(child, 'close')) as [number | null]

      return code
    },
  }
}

function childPidsOf(pid: number): number[] {
  try {
    return execFileSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' })
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(Number)
      .filter(Number.isInteger)
  } catch {
    return []
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)

    return true
  } catch {
    return false
  }
}

async function freePort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const probe = createNetServer()
    probe.once('error', reject)

    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()

      if (address === null || typeof address === 'string') {
        probe.close(() => reject(new Error('Could not determine free port.')))

        return
      }

      const { port } = address
      probe.close((error) => (error ? reject(error) : resolve(port)))
    })
  })
}

async function assertPortFree(url: string): Promise<void> {
  const { hostname, port } = new URL(url)

  await new Promise<void>((resolve, reject) => {
    const probe = createNetServer()
    probe.once('error', reject)

    probe.listen(Number(port), hostname, () => {
      probe.close((error) => (error ? reject(error) : resolve()))
    })
  })
}

test('piston dev parses options and rejects invalid arguments', async () => {
  for (const valid of [
    [],
    ['--port', '4000', '--host', '--open'],
    ['--port=0', '--host=127.0.0.1', '--open=/posts'],
  ]) {
    expect(dev.read(valid)).toBeTypeOf('function')
  }

  for (const invalid of [
    ['--port', 'abc'],
    ['--port', '70000'],
    ['--unknown'],
    ['extra'],
  ]) {
    expect(dev.read(invalid)).toBeUndefined()
  }

  const root = copyFixture('errors')
  expect((await runPiston(root, ['dev', '--unknown'])).status).toBe(2)
  expect((await runPiston(root, ['dev', '--help'])).status).toBe(0)
})

test('piston dev uses declared bindings and warns once about a missing secret', async () => {
  const root = copyFixture('app')

  writeFileSync(
    path.join(root, 'cloudflare.config.ts'),
    `import { bindings, defineWorker } from '../../../dist/config/index.js'
    export default {
      worker: defineWorker({
        name: 'fixture',
        env: {
          ADMIN_OPEN: bindings.text('false'),
          TEST_TOKEN: bindings.secret(),
          MISSING_TOKEN: bindings.secret(),
          SETTINGS: bindings.json({ limit: 3 }),
          CACHE: bindings.kv(),
          LIMIT: bindings.rateLimit({ namespace: '123', simple: { limit: 1, period: 60 } }),
        },
      }),
    }`,
  )

  writeFileSync(path.join(root, '.dev.vars'), 'TEST_TOKEN=placeholder\n')

  writeFileSync(
    path.join(root, 'config/routes.ts'),
    `const app = routes(() => {})
    app.get('/', async (c) => {
      await c.env.CACHE.put('test', 'value')
      const limit = await c.env.LIMIT.limit({
        key: c.req.query('key') ?? 'test',
      })
      return c.json({
        open: c.env.ADMIN_OPEN,
        settings: c.env.SETTINGS,
        hasSecret: c.env.TEST_TOKEN === 'placeholder',
        missingSecret: c.env.MISSING_TOKEN === undefined,
        cache: await c.env.CACHE.get('test'),
        allowed: limit.success,
      })
    })
    export default app`,
  )

  const server = await startDev(root)

  expect(await (await fetch(server.url)).json()).toEqual({
    open: 'false',
    settings: { limit: 3 },
    hasSecret: true,
    missingSecret: true,
    cache: 'value',
    allowed: true,
  })

  expect(await (await fetch(server.url)).json()).toMatchObject({
    allowed: false,
  })

  const log = server.stdout() + server.stderr()

  const warnings = log
    .split('\n')
    .filter((line) => line.includes('MISSING_TOKEN'))

  expect(warnings).toHaveLength(1)
  expect(warnings[0]).toContain('.dev.vars')
  expect(log).not.toContain('placeholder')
  expect(await server.stop()).toBe(130)

  const builder = await createBuilder({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [piston()],
  })

  await builder.buildApp()

  const previewServer = await preview({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [piston()],
    preview: { port: 0 },
  })

  try {
    const previewUrl = previewServer.resolvedUrls?.local[0]

    if (previewUrl === undefined) {
      throw new Error('Expected a local preview URL.')
    }

    expect(
      await (await fetch(`${previewUrl}?key=preview`)).json(),
    ).toMatchObject({
      allowed: true,
    })

    expect(
      await (await fetch(`${previewUrl}?key=preview`)).json(),
    ).toMatchObject({
      allowed: false,
    })
  } finally {
    await previewServer.close()
  }
})

test('piston dev starts without .dev.vars and warns about missing SECRET_KEY', async () => {
  const root = copyFixture('app')

  writeFileSync(
    path.join(root, 'cloudflare.config.ts'),
    `import { bindings, defineWorker } from '../../../dist/config/index.js'
    export default {
      worker: defineWorker({
        name: 'fixture',
        env: {
          SECRET_KEY: bindings.secret(),
        },
      }),
    }`,
  )

  const server = await startDev(root)
  const response = await fetch(server.url)
  expect(response.status).toBe(200)

  const log = server.stdout() + server.stderr()

  const warnings = log.split('\n').filter((line) => line.includes('SECRET_KEY'))

  expect(warnings).toHaveLength(1)
  expect(warnings[0]).toContain('.dev.vars')
  expect(await server.stop()).toBe(130)
})

test('piston dev uses a cloudflare.config.ts that is added while it runs', async () => {
  const root = copyFixture('app')

  writeFileSync(
    path.join(root, 'config/routes.ts'),
    `const app = routes(() => {})
    app.get('/', (c) => c.json({ label: c.env.LABEL ?? null }))
    export default app`,
  )

  const server = await startDev(root)
  const label = async () => (await fetch(server.url)).json()
  expect(await label()).toEqual({ label: null })

  writeFileSync(
    path.join(root, 'cloudflare.config.ts'),
    `import { bindings, defineConfig, defineWorker } from '../../../dist/config/index.js'
    export default defineConfig(({ mode }) => ({
      worker: defineWorker({
        name: 'fixture',
        env: { LABEL: bindings.text(mode === 'development' ? 'added' : 'other') },
      }),
    }))`,
  )

  await vi.waitFor(
    async () => expect(await label()).toEqual({ label: 'added' }),
    { timeout: 20_000, interval: 200 },
  )

  expect(readFileSync(path.join(root, '.piston/names.ts'), 'utf8')).toContain(
    '../cloudflare.config.js',
  )

  expect(await server.stop()).toBe(130)
})

test('piston dev runs scheduled jobs and restarts when their cron changes', async () => {
  const root = copyFixture('jobs')

  cpSync(path.join(fixtures, 'jobs/db'), path.join(root, 'db'), {
    recursive: true,
  })

  const migration = await runPiston(root, ['db', 'migrate'])
  expect(migration.status, migration.stderr).toBe(0)

  const server = await startDev(root, ['--port', '0', '--host', '127.0.0.1'])
  const schedule = path.join(root, 'config/schedule.ts')

  async function runCron(cron: string): Promise<void> {
    const url = new URL('/cdn-cgi/local/scheduled', server.url)
    url.searchParams.set('cron', cron)
    const response = await fetch(url)
    const text = await response.text()
    expect(response.status, `${text}\n${server.stdout()}`).toBe(200)
  }

  async function expectJobs(ids: number[]): Promise<void> {
    await vi.waitFor(
      async () => {
        const result = await fetch(new URL('/jobs', server.url))
        expect(result.status).toBe(200)

        const runs = (await result.json()) as {
          job_id: number
          completed: number
        }[]

        expect(
          runs
            .filter(({ completed }) => completed === 1)
            .map(({ job_id }) => job_id)
            .sort(),
        ).toEqual(ids)
      },
      { timeout: 10_000, interval: 150 },
    )
  }

  await runCron('0 9 * * mon')
  await expectJobs([42])

  writeFileSync(
    schedule,
    readFileSync(schedule, 'utf8')
      .replace('0 9 * * mon', '0 10 * * mon')
      .replace('id: 42', 'id: 43'),
  )

  await vi.waitFor(
    () => expect(server.stdout()).toContain('server restarted.'),
    {
      timeout: 15_000,
      interval: 150,
    },
  )

  await runCron('0 9 * * mon')
  await runCron('0 10 * * mon')
  await expectJobs([42, 43])

  // The failed queue only gets its consumer with a new server.
  writeFileSync(
    path.join(root, 'app/failed_job.ts'),
    'export class FailedJob { static record(): void {} }',
  )

  await vi.waitFor(
    () => expect(server.stdout().split('server restarted.')).toHaveLength(3),
    { timeout: 15_000, interval: 150 },
  )

  // A wrong file name is an error on the page, not the end of the server.
  const wrong = path.join(root, 'app/jobs/WrongName.ts')
  writeFileSync(wrong, 'export class WrongName {}')

  await vi.waitFor(
    async () =>
      expect((await fetch(new URL('/jobs', server.url))).status).toBe(500),
    { timeout: 10_000, interval: 150 },
  )

  rmSync(wrong)

  await vi.waitFor(
    async () =>
      expect((await fetch(new URL('/jobs', server.url))).status).toBe(200),
    { timeout: 10_000, interval: 150 },
  )

  // A mistake in a helper that the running server has not read yet.
  const helper = path.join(root, 'config/times.ts')
  writeFileSync(helper, 'export const minutes = 45')

  writeFileSync(
    schedule,
    `import { minutes } from './times.js'
    export default schedule((every) => every.minutes(minutes).run(WriteJob, { id: 44 }))`,
  )

  await vi.waitFor(
    () => expect(server.stderr()).toContain('server restart failed'),
    { timeout: 10_000, interval: 150 },
  )

  writeFileSync(helper, 'export const minutes = 30')

  await vi.waitFor(
    () => expect(server.stdout().split('server restarted.')).toHaveLength(4),
    { timeout: 15_000, interval: 150 },
  )

  await runCron('*/30 * * * *')
  await expectJobs([42, 43, 44])
  expect(await server.stop()).toBe(130)
})

test(
  'piston dev serves from vite.config.ts with hot reload, dev error page and clean Ctrl+C exit',
  { timeout: 45_000 },
  async () => {
    const root = copyFixture('errors')
    const server = await startDev(root, ['--port', '0', '--host', '127.0.0.1'])

    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/)
    expect(server.stdout()).not.toContain('Database:')

    const crash = await fetch(new URL('/crash', server.url), {
      headers: { accept: 'text/html' },
    })

    const page = await crash.text()
    expect(crash.status).toBe(500)
    expect(page).toContain('Stack trace')
    expect(page).toContain('AccountsController.crash')

    const controllerPath = path.join(
      root,
      'app/controllers/accounts_controller.ts',
    )

    const original = readFileSync(controllerPath, 'utf8')

    writeFileSync(
      controllerPath,
      original.replace('Private crash details.', 'Updated crash details.'),
    )

    await vi.waitFor(
      async () => {
        const reloaded = await fetch(new URL('/crash', server.url), {
          headers: { accept: 'text/html' },
        })

        expect(await reloaded.text()).toContain('Updated crash details.')
      },
      { timeout: 10_000, interval: 150 },
    )

    const pid = server.child.pid
    const descendants = pid === undefined ? [] : childPidsOf(pid)
    expect(descendants.length).toBeGreaterThan(0)
    expect(await server.stop('SIGINT')).toBe(130)

    await vi.waitFor(() => expect(descendants.some(isAlive)).toBe(false), {
      timeout: 5_000,
      interval: 100,
    })

    await assertPortFree(server.url)
  },
)

test(
  'piston dev reports pending migrations on start and on new files without applying them',
  { timeout: 60_000 },
  async () => {
    const root = copyModelsFixture()
    tempRoots.push(root)
    addViteConfig(root)

    expect((await runPiston(root, ['generate', 'migration'])).status).toBe(0)

    expect(
      (await runPiston(root, ['generate', 'migration', 'add_note', '--empty']))
        .status,
    ).toBe(0)

    expect(await pendingMigrations(root)).toHaveLength(2)

    const first = await startDev(root)

    await vi.waitFor(
      () =>
        expect(first.stdout()).toContain(
          'Database: 2 pending migrations. Run piston db migrate.',
        ),
      { timeout: 5_000, interval: 50 },
    )

    expect(await (await fetch(first.url)).json()).toEqual({ hasTable: false })
    expect(await first.stop('SIGINT')).toBe(130)
    await assertPortFree(first.url)

    expect((await runPiston(root, ['db', 'migrate'])).status).toBe(0)
    expect(await pendingMigrations(root)).toEqual([])

    const second = await startDev(root, ['--port', '0', '--host', '127.0.0.1'])
    expect(second.stdout()).not.toContain('Database:')
    expect(await (await fetch(second.url)).json()).toEqual({ hasTable: true })

    writeFileSync(
      path.join(root, 'db/migrate/20990101000000_later.sql'),
      'SELECT 1;\n',
    )

    await vi.waitFor(
      () =>
        expect(second.stdout()).toContain(
          'Database: 1 pending migration. Run piston db migrate.',
        ),
      { timeout: 10_000, interval: 150 },
    )

    const secondPid = second.child.pid

    const secondDescendants =
      secondPid === undefined ? [] : childPidsOf(secondPid)

    expect(await second.stop('SIGTERM')).toBe(143)

    await vi.waitFor(
      () => expect(secondDescendants.some(isAlive)).toBe(false),
      {
        timeout: 5_000,
        interval: 100,
      },
    )

    await assertPortFree(second.url)
    expect(await pendingMigrations(root)).toEqual(['20990101000000_later.sql'])
    expect((await runPiston(root, ['db', 'migrate'])).status).toBe(0)
  },
)

test(
  'piston dev still starts when migration state cannot be read',
  { timeout: 45_000 },
  async () => {
    const root = copyModelsFixture()
    tempRoots.push(root)
    addViteConfig(root)

    // A directory ending in .sql causes readD1Migrations to fail with EISDIR.
    mkdirSync(path.join(root, 'db/migrate/20990101000000_broken.sql'), {
      recursive: true,
    })

    const server = await startDev(root)
    expect(server.stdout()).not.toContain('Database:')

    const response = await fetch(server.url)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ hasTable: false })
    expect(await server.stop('SIGINT')).toBe(130)
  },
)

test(
  'piston dev closes the server if startup fails after listen',
  { timeout: 45_000 },
  async () => {
    const root = copyFixture('errors')
    const pluginPath = path.join(import.meta.dirname, '../dist/vite/index.js')
    const port = await freePort()

    writeFileSync(
      path.join(root, 'vite.config.ts'),
      [
        `import { piston } from ${JSON.stringify(pluginPath)}`,
        'export default {',
        '  plugins: [',
        '    piston(),',
        '    {',
        "      name: 'fail-after-listen',",
        '      configureServer(server) {',
        '        server.printUrls = () => {',
        "          throw new Error('Print failed')",
        '        }',
        '      },',
        '    },',
        '  ],',
        '}',
        '',
      ].join('\n'),
    )

    const result = await runPiston(root, [
      'dev',
      '--port',
      String(port),
      '--host',
      '127.0.0.1',
    ])

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Print failed')
    await assertPortFree(`http://127.0.0.1:${port}/`)
  },
)

test(
  'piston dev keeps watching migrations once after Vite restarts itself',
  { timeout: 60_000 },
  async () => {
    const root = copyModelsFixture()
    tempRoots.push(root)
    addViteConfig(root)

    expect((await runPiston(root, ['generate', 'migration'])).status).toBe(0)
    expect((await runPiston(root, ['db', 'migrate'])).status).toBe(0)

    const server = await startDev(root, ['--port', '0', '--host', '127.0.0.1'])
    expect(server.stdout()).not.toContain('Database:')

    const configPath = path.join(root, 'vite.config.ts')

    writeFileSync(
      configPath,
      `${readFileSync(configPath, 'utf8')}\n// restart\n`,
    )

    await vi.waitFor(
      () => expect(server.stdout()).toContain('server restarted.'),
      { timeout: 15_000, interval: 150 },
    )

    writeFileSync(
      path.join(root, 'db/migrate/20990101000000_after_restart.sql'),
      'SELECT 1;\n',
    )

    const notice = 'Database: 1 pending migration. Run piston db migrate.'

    await vi.waitFor(() => expect(server.stdout()).toContain(notice), {
      timeout: 15_000,
      interval: 150,
    })

    // Give a duplicate watcher a chance to print a second time.
    await new Promise((resolve) => setTimeout(resolve, 300))

    expect(server.stdout().split(notice).length - 1).toBe(1)
    expect(await server.stop('SIGINT')).toBe(130)
  },
)
