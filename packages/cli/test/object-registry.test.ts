import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import {
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { type PreviewServer, createBuilder, preview } from 'vite'
import { piston } from '../src/vite/index.js'
import { bin, fixtures, runPiston } from './support/models-fixture.js'

let root: string
let server: PreviewServer | undefined
let child: ChildProcess | undefined

const shop = `import { randomUUID } from 'node:crypto'

export class RegistryShop extends ApplicationObject {
  // Commands load this file in Node.js, where node: modules must work too.
  token(): string {
    return randomUUID()
  }

  increment(): number {
    const count = (this.ctx.storage.kv.get<number>('count') ?? 0) + 1
    this.ctx.storage.kv.put('count', count)

    return count
  }
}
`

function write(file: string, content: string): void {
  writeFileSync(path.join(root, file), content)
}

function read(file: string): string {
  return readFileSync(path.join(root, file), 'utf8')
}

function registeredClass(): void {
  write(
    'app/objects/registry_shop.ts',
    shop.replace(
      'extends ApplicationObject {',
      "extends ApplicationObject {\n  static lookup = ['domain'] as const\n",
    ),
  )
}

function registryRoutes(): void {
  write(
    'config/routes.ts',
    `export default routes((r) => {
  r.get('/shops/:domain', async (c) => {
    const domain = c.req.param('domain')
    const shop = await RegistryShop.create({ domain })
    const count = await (await RegistryShop.findBy({ domain })).increment()

    return c.json({ id: shop.id, count, rows: await RegisteredObject.count() })
  })

  r.inside(RegistryShop, { by: 'domain' }, (r) => {
    r.get('/inside', (c) => c.text('Inside'))
  })
})
`,
  )
}

function manifest(database: boolean): void {
  write(
    'package.json',
    JSON.stringify({
      name: 'registry-fixture',
      type: 'module',
      dependencies: {
        '@pistonjs/core': 'workspace:*',
        '@pistonjs/objects': 'workspace:*',
        ...(database && { '@pistonjs/database': 'workspace:*' }),
      },
    }),
  )
}

async function command(...args: string[]): Promise<void> {
  const result = await runPiston(root, args)
  expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0)
}

beforeEach(() => {
  root = mkdtempSync(path.join(fixtures, 'copy-object-registry-'))

  for (const folder of ['app/objects', 'config', 'test']) {
    mkdirSync(path.join(root, folder), { recursive: true })
  }

  manifest(true)

  write(
    'app/objects/application_object.ts',
    'export class ApplicationObject extends DurableObject {}\n',
  )

  write('app/objects/registry_shop.ts', shop)

  write(
    'config/routes.ts',
    `export default routes((r) => {
  r.get('/', async (c) => c.json({ count: await RegistryShop.get().increment() }))
})
`,
  )
})

afterEach(async () => {
  if (
    child !== undefined &&
    child.exitCode === null &&
    child.signalCode === null
  ) {
    const closed = once(child, 'close')
    child.kill('SIGINT')
    await closed
  }

  child = undefined
  await server?.close()
  server = undefined
  rmSync(root, { recursive: true, force: true })
})

function settings() {
  return {
    root,
    configFile: false as const,
    logLevel: 'silent' as const,
    plugins: [piston()],
  }
}

function bundle(): string {
  return globSync('.cloudflare/output/v1/workers/default/**/*.js', {
    cwd: root,
  })
    .map(read)
    .join('\n')
}

test('generates the D1 migration only after a lookup is declared', async () => {
  await command('generate', 'migration')
  expect(globSync('db/migrate/*.sql', { cwd: root })).toEqual([])

  registeredClass()
  registryRoutes()

  await command('generate', 'migration')
  const migrations = globSync('db/migrate/*.sql', { cwd: root })
  expect(migrations).toHaveLength(1)

  expect(read(migrations[0] ?? '')).toContain(
    'CREATE TABLE `registered_objects`',
  )

  await command('generate', 'migration')
  expect(globSync('db/migrate/*.sql', { cwd: root })).toEqual(migrations)

  const plugin = path.join(import.meta.dirname, '../dist/vitest/index.js')
  const testing = path.join(import.meta.dirname, '../dist/testing/index.js')

  write(
    'vitest.config.ts',
    `import { pistonTest } from ${JSON.stringify(plugin)}
export default {
  plugins: [pistonTest()],
  resolve: { alias: { '@pistonjs/cli/testing': ${JSON.stringify(testing)} } },
}
`,
  )

  write(
    'test/registry_test.ts',
    `import { expect, test } from 'vitest'

test('pistonTest reaches a registered object', async () => {
  const shop = await RegistryShop.create({ domain: 'test.example' })
  const callback = await runInObject(RegistryShop, shop.id, (shop) => shop.increment())
  expect(callback).toBe(1)
  expect(await shop.increment()).toBe(2)
  expect(await RegisteredObject.count()).toBe(1)

  const inside = await request.get('https://test.example/inside')
  expect(await inside.text()).toBe('Inside')
  expect((await request.get('https://other.example/inside')).status).toBe(404)
})
`,
  )

  await command('test', 'registry_test.ts')
})

test('the production build runs registered objects and their D1 model', async () => {
  registeredClass()
  registryRoutes()
  await command('generate', 'migration')
  await command('db', 'migrate')

  const builder = await createBuilder(settings())
  await builder.buildApp()
  expect(bundle()).toContain('registered_objects')

  server = await preview({ ...settings(), preview: { port: 0 } })
  const url = server.resolvedUrls?.local[0]
  expect(url).toBeDefined()

  const response = await fetch(new URL('/shops/production.example', url))
  expect(response.status).toBe(200)

  expect(await response.json()).toEqual({
    id: expect.any(String),
    count: 1,
    rows: 1,
  })

  expect((await fetch(new URL('/inside', url))).status).toBe(404)
  const { hostname } = new URL(url ?? '')
  await fetch(new URL(`/shops/${hostname}`, url))
  const inside = await fetch(new URL('/inside', url))
  expect(await inside.text()).toBe('Inside')
})

test('a lookup class can start without a database package and reports the missing package on create', async () => {
  manifest(false)
  registeredClass()

  write(
    'config/routes.ts',
    `export default routes((r) => {
  r.get('/', async (c) => {
    try {
      await RegistryShop.create({ domain: 'missing-db.example' })
      return c.text('No error', 500)
    } catch (error) {
      return c.text(String(error))
    }
  })
})
`,
  )

  const builder = await createBuilder(settings())
  await builder.buildApp()
  expect(bundle()).not.toContain('registered_objects')

  server = await preview({ ...settings(), preview: { port: 0 } })
  const url = server.resolvedUrls?.local[0]
  expect(url).toBeDefined()
  const response = await fetch(new URL('/', url))
  expect(await response.text()).toContain('Add @pistonjs/database')
})

test('piston dev reloads the Worker when static lookup is added to an existing class', async () => {
  const plugin = path.join(import.meta.dirname, '../dist/vite/index.js')

  write(
    'vite.config.ts',
    `import { piston } from ${JSON.stringify(plugin)}\nexport default { plugins: [piston()] }\n`,
  )

  child = spawn(
    process.execPath,
    [bin, 'dev', '--port', '0', '--host', '127.0.0.1'],
    {
      cwd: root,
      env: { ...process.env, NO_COLOR: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )

  let output = ''

  for (const stream of [child.stdout, child.stderr]) {
    stream?.setEncoding('utf8').on('data', (chunk: string) => {
      output += chunk
    })
  }

  const url = await vi.waitFor(
    () => {
      const match = /Local:\s+(https?:\/\/[^\s]+)/.exec(output)?.[1]

      if (match === undefined)
        throw new Error(output || 'Waiting for piston dev.')

      return match
    },
    { timeout: 15_000, interval: 100 },
  )

  expect(await (await fetch(url)).json()).toEqual({ count: 1 })
  registeredClass()
  registryRoutes()
  await command('generate', 'migration')
  await command('db', 'migrate')
  let attempt = 0

  await vi.waitFor(
    async () => {
      // A request that a reload interrupts can leave its key taken.
      attempt += 1
      const response = await fetch(new URL(`/shops/dev${attempt}.example`, url))
      expect(response.status, output).toBe(200)

      expect(await response.json()).toEqual({
        id: expect.any(String),
        count: 1,
        rows: expect.any(Number),
      })
    },
    { timeout: 15_000, interval: 150 },
  )
})
