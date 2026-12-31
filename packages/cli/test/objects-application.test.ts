import { type ChildProcess, spawn } from 'node:child_process'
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
import path from 'node:path'
import {
  type PreviewServer,
  type ViteDevServer,
  createBuilder,
  createServer,
  preview,
} from 'vite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { piston } from '../src/vite/index.js'
import { bin, fixtures, runPiston } from './support/models-fixture.js'

const pluginPath = path.join(import.meta.dirname, '../dist/vite/index.js')

let root = ''
let server: ViteDevServer | PreviewServer | undefined
const runningProcesses: ChildProcess[] = []

beforeEach(() => {
  root = mkdtempSync(path.join(fixtures, 'copy-objects-'))
  const fixture = path.join(fixtures, 'objects')

  for (const entry of [
    'app',
    'config',
    'db',
    'package.json',
    'tsconfig.json',
  ]) {
    cpSync(path.join(fixture, entry), path.join(root, entry), {
      recursive: true,
    })
  }
})

afterEach(async () => {
  for (const child of runningProcesses.splice(0)) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
      await once(child, 'close').catch(() => {})
    }
  }

  await server?.close()
  server = undefined
  rmSync(root, { recursive: true, force: true })
})

function settings(folder = root) {
  return {
    root: folder,
    configFile: false as const,
    logLevel: 'silent' as const,
    plugins: [piston()],
  }
}

async function startDevProcess(dir: string) {
  writeFileSync(
    path.join(dir, 'vite.config.ts'),
    `import { piston } from ${JSON.stringify(pluginPath)}\nexport default { plugins: [piston()] }\n`,
  )

  const child = spawn(
    process.execPath,
    [bin, 'dev', '--port', '0', '--host', '127.0.0.1'],
    {
      cwd: dir,
      env: { ...process.env, NO_COLOR: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  )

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

test('the production build exports live objects, keeps config tombstones, and runs controllers, jobs and errors', async () => {
  expect((await runPiston(root, ['db', 'migrate'])).status).toBe(0)

  writeFileSync(
    path.join(root, 'cloudflare.config.ts'),
    `import { defineWorker } from '../../../dist/config/index.js'

export default {
  worker: defineWorker({
    name: 'objects-fixture',
    exports: {
      RetiredObject: { type: 'durable-object', state: 'deleted' },
      LegacyCounter: {
        type: 'durable-object',
        state: 'renamed',
        renamedTo: 'Counter',
      },
    },
  }),
}
`,
  )

  const builder = await createBuilder(settings())
  await builder.buildApp()

  const config = JSON.parse(
    readFileSync(
      path.join(
        root,
        '.cloudflare/output/v1/workers/default/worker.config.json',
      ),
      'utf8',
    ),
  ) as {
    env: Record<string, unknown>
    exports: Record<string, unknown>
  }

  expect(config.exports).toEqual({
    Counter: { type: 'durable-object', storage: 'sqlite' },
    RetiredObject: { type: 'durable-object', state: 'deleted' },
    LegacyCounter: {
      type: 'durable-object',
      state: 'renamed',
      renamedTo: 'Counter',
    },
  })

  expect(config.env).not.toHaveProperty('Counter')
  expect(config.exports).not.toHaveProperty('ApplicationObject')
  expect(config.exports).not.toHaveProperty('BaseRoom')

  server = await preview({ ...settings(), preview: { port: 0 } })
  const url = server.resolvedUrls?.local[0]

  if (url === undefined) throw new Error('The preview server is not listening.')

  const increment = await fetch(new URL('/counters/prod', url), {
    method: 'POST',
  })

  expect(increment.status).toBe(200)
  expect(await increment.json()).toEqual({ count: 1, memory: 1 })

  const queued = await fetch(new URL('/counters/prod/queue', url), {
    method: 'POST',
  })

  expect(queued.status).toBe(202)

  await vi.waitFor(
    async () => {
      const response = await fetch(new URL('/counters/prod', url))
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ count: 3, memory: 3 })
    },
    { timeout: 15_000, interval: 150 },
  )

  const quota = await fetch(new URL('/errors/quota', url), {
    headers: { accept: 'application/json' },
  })

  expect(quota.status).toBe(429)

  expect(await quota.json()).toEqual({
    error: { code: 'quota_exceeded', message: 'Too many requests.' },
  })

  const missing = await fetch(new URL('/errors/missing', url), {
    headers: { accept: 'application/json' },
  })

  expect(missing.status).toBe(404)

  expect(await missing.json()).toEqual({
    error: { code: 'record_not_found', message: 'Not found.' },
  })

  const unexpected = await fetch(new URL('/errors/unexpected', url), {
    headers: { accept: 'application/json' },
  })

  expect(unexpected.status).toBe(500)
  const unexpectedBody = await unexpected.text()
  expect(unexpectedBody).not.toContain('Internal secret failure.')

  expect(JSON.parse(unexpectedBody)).toEqual({
    error: { code: 'internal_error', message: 'Internal server error.' },
  })
})

test.each([
  ['deleted', "{ type: 'durable-object', state: 'deleted' }"],
  [
    'renamed',
    "{ type: 'durable-object', state: 'renamed', renamedTo: 'NewCounter' }",
  ],
  [
    'transferred',
    "{ type: 'durable-object', state: 'transferred', transferredTo: 'other-worker' }",
  ],
])(
  'refuses to build when cloudflare.config.ts marks a live object as %s',
  async (state, entry) => {
    writeFileSync(
      path.join(root, 'cloudflare.config.ts'),
      `import { defineWorker } from '../../../dist/config/index.js'

export default {
  worker: defineWorker({
    name: 'objects-fixture',
    exports: { Counter: ${entry} },
  }),
}
`,
    )

    await expect(createBuilder(settings())).rejects.toThrow(
      `cloudflare.config.ts marks Counter as ${state}, but app/objects/rooms/counter.ts still exists`,
    )
  },
)

test('fails with a clear message when app/objects/ has files without @pistonjs/objects', async () => {
  const appRoot = mkdtempSync(path.join(fixtures, 'copy-no-objects-'))

  try {
    for (const entry of ['app', 'config', 'package.json']) {
      cpSync(path.join(fixtures, 'app', entry), path.join(appRoot, entry), {
        recursive: true,
      })
    }

    mkdirSync(path.join(appRoot, 'app/objects'), { recursive: true })

    writeFileSync(
      path.join(appRoot, 'app/objects/counter.ts'),
      'export class Counter {}\n',
    )

    await expect(createServer(settings(appRoot))).rejects.toThrow(
      '@pistonjs/objects',
    )
  } finally {
    rmSync(appRoot, { recursive: true, force: true })
  }
})

test(
  'piston dev adds, abstracts, recovers from errors and deletes objects on a running server',
  { timeout: 60_000 },
  async () => {
    expect((await runPiston(root, ['db', 'migrate'])).status).toBe(0)

    const dev = await startDevProcess(root)

    expect(
      await (
        await fetch(new URL('/counters/dev', dev.url), { method: 'POST' })
      ).json(),
    ).toEqual({ count: 1, memory: 1 })

    const scoreboardFile = path.join(root, 'app/objects/scoreboard.ts')

    writeFileSync(
      scoreboardFile,
      [
        'export class Scoreboard extends ApplicationObject {',
        "  today(): string { return '2-1' }",
        '}',
        '',
      ].join('\n'),
    )

    const routesFile = path.join(root, 'config/routes.ts')
    const originalRoutes = readFileSync(routesFile, 'utf8')

    writeFileSync(
      routesFile,
      originalRoutes.replace(
        '})',
        "  r.get('/scores', async (c) => c.json({ score: await Scoreboard.get().today() }))\n})",
      ),
    )

    await vi.waitFor(
      async () => {
        const response = await fetch(new URL('/scores', dev.url))
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ score: '2-1' })
      },
      { timeout: 20_000, interval: 150 },
    )

    // Making the class abstract removes it from Durable Object exports on restart.
    const restartsBeforeAbstract = dev
      .stdout()
      .split('server restarted.').length

    writeFileSync(
      scoreboardFile,
      [
        'export abstract class Scoreboard extends ApplicationObject {',
        "  today(): string { return '2-1' }",
        '}',
        '',
      ].join('\n'),
    )

    await vi.waitFor(
      () =>
        expect(dev.stdout().split('server restarted.').length).toBeGreaterThan(
          restartsBeforeAbstract,
        ),
      { timeout: 20_000, interval: 150 },
    )

    const afterAbstract = await fetch(new URL('/scores', dev.url))
    expect(afterAbstract.status).toBe(500)

    // A conflicting cloudflare.config.ts must not end piston dev.
    const configFile = path.join(root, 'cloudflare.config.ts')

    writeFileSync(
      configFile,
      `import { defineWorker } from '../../../dist/config/index.js'

export default {
  worker: defineWorker({
    name: 'objects-fixture',
    exports: { Counter: { type: 'durable-object', state: 'deleted' } },
  }),
}
`,
    )

    await vi.waitFor(
      () => expect(dev.stderr()).toContain('server restart failed'),
      { timeout: 15_000, interval: 150 },
    )

    expect(dev.child.exitCode).toBeNull()

    // Fixing the config and deleting the temporary object recovers cleanly.
    const restartsBeforeRecover = dev.stdout().split('server restarted.').length

    writeFileSync(
      configFile,
      `import { defineWorker } from '../../../dist/config/index.js'

export default {
  worker: defineWorker({
    name: 'objects-fixture',
  }),
}
`,
    )

    await vi.waitFor(
      () =>
        expect(dev.stdout().split('server restarted.').length).toBeGreaterThan(
          restartsBeforeRecover,
        ),
      { timeout: 20_000, interval: 150 },
    )

    writeFileSync(routesFile, originalRoutes)
    rmSync(scoreboardFile)

    await vi.waitFor(
      async () => {
        const response = await fetch(new URL('/counters/dev', dev.url))
        expect(response.status).toBe(200)
        expect(existsSync(scoreboardFile)).toBe(false)
      },
      { timeout: 15_000, interval: 150 },
    )

    expect(await dev.stop('SIGINT')).toBe(130)
  },
)
