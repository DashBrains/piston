import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import {
  type PreviewServer,
  type ViteDevServer,
  createBuilder,
  createServer,
  preview,
} from 'vite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { isRuntimeGlobal } from '../src/autoload/runtime-types.js'
import { piston } from '../src/vite/index.js'

const fixture = path.join(import.meta.dirname, 'fixtures/app')
const routingFixture = path.join(import.meta.dirname, 'fixtures/routing')

const answer = {
  greeting: 'Hello guest, meet Post and User',
  home: 'HomeController',
  invoice: 'invoice',
  receipt: 'local',
}

let root = ''
let server: ViteDevServer | PreviewServer | undefined

beforeEach(() => {
  // Beside the fixture, so that it finds the installed packages.
  root = mkdtempSync(path.join(import.meta.dirname, 'fixtures/copy-'))
  copyFixture(fixture, root)
})

function copyFixture(source: string, destination: string): void {
  for (const entry of ['app', 'config', 'package.json', 'tsconfig.json']) {
    cpSync(path.join(source, entry), path.join(destination, entry), {
      recursive: true,
    })
  }
}

afterEach(async () => {
  await server?.close()
  server = undefined
  rmSync(root, { recursive: true })
})

function settings(folder = root) {
  return {
    root: folder,
    configFile: false as const,
    logLevel: 'silent' as const,
    plugins: [piston()],
  }
}

function runTool(name: string, args: readonly string[]) {
  const packages = path.join(import.meta.dirname, '..')

  const bins = [packages, path.join(packages, '../..')].map((folder) =>
    path.join(folder, 'node_modules/.bin'),
  )

  return spawnSync(name, args, {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      NO_COLOR: '1',
      PATH: [...bins, process.env.PATH].join(path.delimiter),
    },
    timeout: 25_000,
  })
}

async function buildApp(folder = root): Promise<void> {
  const builder = await createBuilder(settings(folder))
  await builder.buildApp()
}

async function read(): Promise<unknown> {
  const url = server?.resolvedUrls?.local[0]

  if (url === undefined) throw new Error('The server is not listening.')

  const response = await fetch(url)

  if (!response.ok) throw new Error(`The app answered ${response.status}.`)

  return response.json()
}

test('the production build runs and keeps every class name', async () => {
  await buildApp()
  server = await preview({ ...settings(), preview: { port: 0 } })

  expect(await read()).toEqual(answer)

  const generated = (file: string): string =>
    readFileSync(path.join(root, file), 'utf8')

  const workerConfig = generated(
    '.cloudflare/output/v1/workers/default/worker.config.json',
  )

  expect(workerConfig).not.toMatch(
    /BUCKET|JOBS|FAILED_JOBS|"type":"r2"|"type":"queue"|"exports"/,
  )

  expect(generated('.piston/worker.ts')).not.toMatch(
    /createJobConsumer|queue:|@pistonjs\/objects|registerObjectErrors/,
  )

  expect(generated('.piston/names.ts')).not.toMatch(
    /@pistonjs\/jobs|FAILED_JOBS|@pistonjs\/objects|durableNamespaces|@pistonjs\/storage|BUCKET|StoredFile/,
  )
})

test('resource paths and pathTo use the controller names in a production build', async () => {
  const routing = path.join(root, 'routing')
  mkdirSync(routing)
  copyFixture(routingFixture, routing)
  await buildApp(routing)
  server = await preview({ ...settings(routing), preview: { port: 0 } })
  const url = server.resolvedUrls?.local[0]

  if (url === undefined) throw new Error('The server is not listening.')

  const resource = await fetch(new URL('/blog_posts', url))
  expect(resource.status).toBe(200)
  expect(resource.headers.get('x-before')).toBe('index')
  expect(await resource.json()).toEqual({ path: '/blog_posts' })
  const nested = await fetch(new URL('/blog_posts/4/comments/5', url))
  expect(await nested.json()).toEqual({ blogPostId: '4', id: '5' })

  const scoped = await fetch(new URL('/admin/acme/products', url))
  expect(scoped.status).toBe(200)
  expect(scoped.headers.get('x-admin-store')).toBe('acme')

  expect(await scoped.json()).toEqual({
    store: 'acme',
    action: 'index',
    path: '/admin/acme/products',
  })

  const scopedNested = await fetch(
    new URL('/admin/acme/products/4/comments/5', url),
  )

  expect(await scopedNested.json()).toEqual({
    store: 'acme',
    productId: '4',
    id: '5',
  })
})

test('an app opened through a linked folder builds and runs', async () => {
  const link = `${root}-link`
  symlinkSync(root, link)

  try {
    await buildApp(link)
    server = await preview({ ...settings(link), preview: { port: 0 } })

    expect(await read()).toEqual(answer)
  } finally {
    rmSync(link)
  }
})

async function startDevelopment(): Promise<void> {
  const dev = await createServer({ ...settings(), server: { port: 0 } })
  server = dev
  await dev.listen()
}

async function eventually(check: () => Promise<void>): Promise<void> {
  await vi.waitFor(check, { timeout: 10_000, interval: 100 })
}

test('development picks up changed, new and removed classes', async () => {
  await startDevelopment()
  expect(await read()).toEqual(answer)

  const home = path.join(root, 'app/controllers/home_controller.ts')
  const clock = path.join(root, 'app/services/clock.ts')
  const original = readFileSync(home, 'utf8')

  writeFileSync(
    home,
    'export class HomeController extends ApplicationController { index() { return Clock.time() } }',
  )

  writeFileSync(
    clock,
    "export class Clock { static time() { return { now: 'noon' } } }",
  )

  await eventually(async () => expect(await read()).toEqual({ now: 'noon' }))

  rmSync(clock)
  await eventually(() => expect(read()).rejects.toThrow('500'))

  writeFileSync(home, original)
  await eventually(async () => expect(await read()).toEqual(answer))

  for (const file of ['classes.js', 'loaded-classes.js', 'names.ts']) {
    expect(readFileSync(path.join(root, '.piston', file), 'utf8')).not.toMatch(
      /clock/i,
    )
  }
})

test('development fails while two files hold one class, then recovers', async () => {
  await startDevelopment()
  expect(await read()).toEqual(answer)

  const duplicate = path.join(root, 'app/services/post.ts')
  writeFileSync(duplicate, 'export class Post {}')
  await eventually(() => expect(read()).rejects.toThrow('500'))

  rmSync(duplicate)
  await eventually(async () => expect(await read()).toEqual(answer))
})

test('development recovers after the routes file is removed', async () => {
  await startDevelopment()

  const file = path.join(root, 'config/routes.ts')
  const original = readFileSync(file, 'utf8')

  rmSync(file)
  await eventually(() => expect(read()).rejects.toThrow('500'))

  writeFileSync(file, original)
  await eventually(async () => expect(await read()).toEqual(answer))
})

test('every global of a running Worker is a taken name', async () => {
  writeFileSync(
    path.join(root, 'config/routes.ts'),
    `class GlobalsController extends Controller {
      index() {
        const names = []
        for (let scope = globalThis; scope; scope = Object.getPrototypeOf(scope)) {
          names.push(...Object.getOwnPropertyNames(scope))
        }
        return names
      }
    }
    export default routes((r) => r.root(GlobalsController, 'index'))`,
  )

  await startDevelopment()

  const names = (await read()) as string[]
  const possible = names.filter((name) => /^[A-Z][A-Za-z0-9]*$/.test(name))

  expect(possible).toContain('WebSocketPair')
  expect(possible.filter((name) => !isRuntimeGlobal(name))).toEqual([])
})

test('an application without routes says which file to create', async () => {
  rmSync(path.join(root, 'config/routes.ts'))

  await expect(buildApp()).rejects.toThrow('config/routes.ts is missing')
})

test.each([
  ['another class', 'export class Article extends ApplicationModel {}'],
  ['a default export', 'export default class Post extends ApplicationModel {}'],
])('the build and tsc reject a file with %s', async (_, code) => {
  writeFileSync(path.join(root, 'app/models/post.ts'), code)

  await expect(buildApp()).rejects.toThrow(
    'app/models/post.ts must export a class named Post, as in "export class Post".',
  )

  const check = runTool('tsc', ['--noEmit'])
  expect(check.status).not.toBe(0)
  expect(check.stdout).toContain('.piston/names.ts')
})

test('a failing test reports the line in its source file', () => {
  mkdirSync(path.join(root, 'test'))

  writeFileSync(
    path.join(root, 'test/broken_test.ts'),
    [
      "import { test } from 'vitest'",
      '',
      'interface Removed { by: "the compiler" }',
      '',
      "test('breaks', () => {",
      '  const model: Removed | Post = new Post(1)',
      '  throw new Error(`broken ${model.id}`)',
      '})',
    ].join('\n'),
  )

  writeFileSync(
    path.join(root, 'vitest.config.ts'),
    "import { pistonTest } from '../../../dist/vitest/index.js'\nexport default { plugins: [pistonTest()] }",
  )

  const run = runTool('vitest', ['run'])

  expect(run.stderr).toContain('Error: broken 1')
  expect(run.stderr).toContain('test/broken_test.ts:7:9')
})
