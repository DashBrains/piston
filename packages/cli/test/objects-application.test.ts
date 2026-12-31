import { type ChildProcess, spawn } from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import {
  cpSync,
  existsSync,
  globSync,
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
import { type Vitest, startVitest } from 'vitest/node'
import { writeTypes } from '../src/autoload/index.js'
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
    Store: { type: 'durable-object', storage: 'sqlite' },
    RetiredObject: { type: 'durable-object', state: 'deleted' },
    LegacyCounter: {
      type: 'durable-object',
      state: 'renamed',
      renamedTo: 'Counter',
    },
  })

  expect(config.env).not.toHaveProperty('Counter')
  expect(config.env).not.toHaveProperty('Store')
  expect(config.exports).not.toHaveProperty('ApplicationObject')
  expect(config.exports).not.toHaveProperty('BaseRoom')

  const bundle = globSync('.cloudflare/output/v1/workers/default/**/*.js', {
    cwd: root,
  })
    .map((file) => readFileSync(path.join(root, file), 'utf8'))
    .join('\n')

  expect(bundle).toContain('20261231000000_create_categories_and_products.sql')
  expect(bundle).toContain('CREATE TABLE `categories`')
  expect(bundle).toContain('CREATE TABLE `products`')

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

  // r.inside resource + chained object jobs + production 500 hiding details.
  const createdProduct = await fetch(new URL('/stores/prod/products', url), {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      origin: new URL(url).origin,
    },
    body: JSON.stringify({ name: 'Lantern', price: 15, category: 'Gear' }),
  })

  expect(createdProduct.status).toBe(201)
  const lantern = (await createdProduct.json()) as { id: number }

  const restockQueued = await fetch(
    new URL(`/stores/prod/products/${lantern.id}/restock`, url),
    {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        origin: new URL(url).origin,
      },
      body: JSON.stringify({ add: 5, tag: 'prod' }),
    },
  )

  expect(restockQueued.status).toBe(202)

  await vi.waitFor(
    async () => {
      const response = await fetch(
        new URL(`/stores/prod/products/${lantern.id}`, url),
        { headers: { accept: 'application/json' } },
      )

      expect(response.status).toBe(200)

      expect(await response.json()).toMatchObject({
        name: 'Lantern [prod]',
        price: 20,
      })
    },
    { timeout: 15_000, interval: 150 },
  )

  const insideBoom = await fetch(new URL('/stores/prod/boom', url), {
    headers: { accept: 'application/json' },
  })

  expect(insideBoom.status).toBe(500)
  const boomBody = await insideBoom.text()
  expect(boomBody).not.toContain('Inside store explosion')

  expect(JSON.parse(boomBody)).toEqual({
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

test('removing the package leaves no import of an object that is gone', async () => {
  await writeTypes(root)
  const file = path.join(root, '.piston/objects.ts')
  expect(readFileSync(file, 'utf8')).toContain('rooms/counter.js')

  rmSync(path.join(root, 'app/objects'), { recursive: true })
  const manifest = path.join(root, 'package.json')

  writeFileSync(
    manifest,
    readFileSync(manifest, 'utf8').replace(
      '"@pistonjs/objects"',
      '"@pistonjs/other"',
    ),
  )

  await writeTypes(root)
  expect(readFileSync(file, 'utf8')).not.toContain('import')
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

    // r.inside works in piston dev, and the dev error page shows inside stacks.
    const devOrigin = new URL(dev.url).origin

    const createdDev = await fetch(new URL('/stores/dev/products', dev.url), {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        origin: devOrigin,
      },
      body: JSON.stringify({ name: 'Compass', price: 30 }),
    })

    expect(createdDev.status).toBe(201)

    const listedDev = await fetch(new URL('/stores/dev/products', dev.url), {
      headers: { accept: 'application/json' },
    })

    expect(listedDev.status).toBe(200)

    expect(await listedDev.json()).toMatchObject([
      { name: 'Compass', price: 30 },
    ])

    const devBoom = await fetch(new URL('/stores/dev/boom', dev.url), {
      headers: { accept: 'text/html' },
    })

    expect(devBoom.status).toBe(500)
    const devBoomHtml = await devBoom.text()
    expect(devBoomHtml).toContain('Inside store explosion')
    expect(devBoomHtml).toContain('Stack trace')
    expect(devBoomHtml).toContain('products_controller')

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
        /\n\}\)\s*$/,
        "\n  r.get('/scores', async (c) => c.json({ score: await Scoreboard.get().today() }))\n})\n",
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

test(
  'piston dev restarts objects when a migration in db/objects/ is added, edited or removed without pending warnings',
  { timeout: 60_000 },
  async () => {
    expect((await runPiston(root, ['db', 'migrate'])).status).toBe(0)

    const dev = await startDevProcess(root)
    expect(dev.stdout()).not.toContain('Database:')

    const columns = async (): Promise<unknown> =>
      (await fetch(new URL('/stores/main/columns', dev.url))).json()

    expect(await columns()).toContain('name')

    const addedFile = path.join(
      root,
      'db/objects/store/20990101000000_add_sku.sql',
    )

    const restartsBeforeBlank = dev.stdout().split('server restarted.').length
    writeFileSync(addedFile, '-- The SQL comes later.\n')

    await vi.waitFor(
      () =>
        expect(dev.stdout().split('server restarted.').length).toBeGreaterThan(
          restartsBeforeBlank,
        ),
      { timeout: 20_000, interval: 150 },
    )

    // The object wakes without recording the file, so its SQL still runs below.
    expect(await columns()).not.toContain('sku')

    const restartsBeforeAdd = dev.stdout().split('server restarted.').length

    writeFileSync(addedFile, 'ALTER TABLE `products` ADD `sku` text;\n')

    await vi.waitFor(
      () => {
        expect(dev.stdout().split('server restarted.').length).toBeGreaterThan(
          restartsBeforeAdd,
        )

        expect(
          readFileSync(path.join(root, '.piston/objects.ts'), 'utf8'),
        ).toContain('20990101000000_add_sku.sql')
      },
      { timeout: 20_000, interval: 150 },
    )

    expect(dev.stdout()).not.toContain('Database:')
    expect(await columns()).toContain('sku')

    const restartsBeforeEdit = dev.stdout().split('server restarted.').length

    writeFileSync(addedFile, 'ALTER TABLE `products` ADD `barcode` text;\n')

    await vi.waitFor(
      () => {
        expect(dev.stdout().split('server restarted.').length).toBeGreaterThan(
          restartsBeforeEdit,
        )

        expect(
          readFileSync(path.join(root, '.piston/objects.ts'), 'utf8'),
        ).toContain('`barcode`')
      },
      { timeout: 20_000, interval: 150 },
    )

    const restartsBeforeRemove = dev.stdout().split('server restarted.').length

    rmSync(addedFile)

    await vi.waitFor(
      () => {
        expect(dev.stdout().split('server restarted.').length).toBeGreaterThan(
          restartsBeforeRemove,
        )

        expect(
          readFileSync(path.join(root, '.piston/objects.ts'), 'utf8'),
        ).not.toContain('20990101000000_add_sku.sql')
      },
      { timeout: 20_000, interval: 150 },
    )

    expect(await dev.stop('SIGINT')).toBe(130)
  },
)

test(
  'db reset, db seed and jobs retry call the objects with the generated objects file',
  { timeout: 60_000 },
  async () => {
    const generated = await runPiston(root, ['generate', 'failed-jobs'])
    expect(generated.status, generated.stderr).toBe(0)
    expect((await runPiston(root, ['db', 'migrate'])).status).toBe(0)

    writeFileSync(
      path.join(root, 'db/seeds.ts'),
      `await Counter.named('seeded').add(4)
await BumpCounterJob.later({ name: 'seeded', amount: 2 })

const seededCategory = await Store.named('seeded').addCategory('Tools')
const seededProduct = await Store.named('seeded').addProduct({
  name: 'Saw',
  price: 10,
  categoryId: seededCategory.id,
})

await FailedJob.create({
  messageId: 'message-1',
  job: 'BumpCounterJob',
  args: JSON.stringify({ name: 'seeded', amount: 10 }),
  errorName: 'Error',
  errorMessage: 'temporary error',
  attempts: 1,
  failedAt: new Date(),
})

await FailedJob.record({
  messageId: 'message-2',
  job: 'RestockProductJob',
  args: { productId: seededProduct.id, add: 15, tag: 'retried' },
  object: { class: 'Store', name: 'seeded' },
  error: { name: 'Error', message: 'store busy', stack: null },
  attempts: 6,
  failedAt: new Date(),
})
`,
    )

    const resetResult = await runPiston(root, ['db', 'reset'])
    expect(resetResult.status, resetResult.stderr).toBe(0)

    expect(
      readFileSync(path.join(root, '.piston/objects.ts'), 'utf8'),
    ).toContain('20261231000000_create_categories_and_products.sql')

    const failedList = await runPiston(root, ['jobs', 'failed', '--json'])
    expect(failedList.status, failedList.stderr).toBe(0)

    expect(JSON.parse(failedList.stdout)).toMatchObject([
      { job: 'BumpCounterJob', object: null },
      {
        job: 'RestockProductJob',
        object: { class: 'Store', name: 'seeded' },
      },
    ])

    const retried = await runPiston(root, ['jobs', 'retry', '--all'])
    expect(retried.status, retried.stderr).toBe(0)
    expect(retried.stdout).toContain('(BumpCounterJob).')
    expect(retried.stdout).toContain('(RestockProductJob).')

    server = await createServer({
      ...settings(),
      server: { host: '127.0.0.1', port: 0 },
    })

    await server.listen()

    const response = await fetch(
      new URL('/counters/seeded', server.resolvedUrls?.local[0]),
    )

    expect(await response.json()).toEqual({ count: 16, memory: 0 })

    const seededProducts = await fetch(
      new URL('/stores/seeded/products', server.resolvedUrls?.local[0]),
      { headers: { accept: 'application/json' } },
    )

    expect(await seededProducts.json()).toMatchObject([
      { name: 'Saw [retried]', price: 25 },
    ])
  },
)

test(
  'watch mode runs the tests again with an added object and with changed object migrations',
  { timeout: 60_000 },
  async () => {
    cpSync(
      path.join(fixtures, 'objects/vitest.config.ts'),
      path.join(root, 'vitest.config.ts'),
    )

    mkdirSync(path.join(root, 'test'))

    writeFileSync(
      path.join(root, 'test/watch_test.ts'),
      `import { exports } from 'cloudflare:workers'
import { test } from 'vitest'

test('reports the objects', async () => {
  const names = ['Counter', 'Store', 'Scoreboard'].filter((name) => name in exports)
  const columns = await Store.named('watched').columns()
  names.push(...columns.filter((name) => ['sku', 'barcode'].includes(name)))
  if ('Scoreboard' in exports) names.push(await exports.Scoreboard.getByName('a').today())
  console.log(names.join(', '))
})
`,
    )

    const runs = new EventEmitter()
    let names = ''

    let vitest: Vitest | undefined

    function nextRun() {
      return once(runs, 'finished', { signal: AbortSignal.timeout(20_000) })
    }

    try {
      const initial = nextRun()

      vitest = await startVitest('test', ['watch_test.ts'], {
        root,
        watch: true,
        reporters: [
          {
            onUserConsoleLog(log) {
              names = log.content.trim()
            },
            onTestRunEnd() {
              runs.emit('finished', names)
              names = ''
            },
          },
        ],
      })

      expect(await initial).toEqual(['Counter, Store'])

      const addedMigration = nextRun()

      const extraSql = path.join(
        root,
        'db/objects/store/20990101000000_add_sku.sql',
      )

      writeFileSync(extraSql, 'ALTER TABLE `products` ADD `sku` text;\n')

      expect(await addedMigration).toEqual(['Counter, Store, sku'])

      expect(
        readFileSync(path.join(root, '.piston/objects.ts'), 'utf8'),
      ).toContain('20990101000000_add_sku.sql')

      const editedMigration = nextRun()
      writeFileSync(extraSql, 'ALTER TABLE `products` ADD `barcode` text;\n')
      expect(await editedMigration).toEqual(['Counter, Store, barcode'])

      expect(
        readFileSync(path.join(root, '.piston/objects.ts'), 'utf8'),
      ).toContain('`barcode`')

      const removedMigration = nextRun()
      rmSync(extraSql)
      expect(await removedMigration).toEqual(['Counter, Store'])

      expect(
        readFileSync(path.join(root, '.piston/objects.ts'), 'utf8'),
      ).not.toContain('20990101000000_add_sku.sql')

      const added = nextRun()

      writeFileSync(
        path.join(root, 'app/objects/scoreboard.ts'),
        "export class Scoreboard extends ApplicationObject {\n  today(): string { return '2-1' }\n}\n",
      )

      expect(await added).toEqual(['Counter, Store, Scoreboard, 2-1'])
    } finally {
      await vitest?.close()
    }
  },
)
