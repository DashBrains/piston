import {
  cpSync,
  mkdirSync,
  mkdtempSync,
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
import { piston } from '../src/vite/index.js'

const fixture = path.join(import.meta.dirname, 'fixtures/circular')

const answer = {
  greeting: 'Hello guest, meet Post and User',
  home: 'HomeController',
  invoice: 'Invoice',
}

let root = ''
let server: ViteDevServer | PreviewServer | undefined

beforeEach(() => {
  // Beside the fixture, so that it finds the installed packages.
  root = mkdtempSync(path.join(import.meta.dirname, 'fixtures/copy-'))

  for (const entry of ['app', 'config', 'package.json']) {
    cpSync(path.join(fixture, entry), path.join(root, entry), {
      recursive: true,
    })
  }
})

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

test('development picks up changed, new and removed classes', async () => {
  const dev = await createServer({ ...settings(), server: { port: 0 } })
  server = await dev.listen()
  expect(await read()).toEqual(answer)

  const home = path.join(root, 'app/controllers/home_controller.ts')

  writeFileSync(
    home,
    'export class HomeController extends ApplicationController { index() { return Clock.time() } }',
  )

  const clock = path.join(root, 'app/services/clock.ts')

  writeFileSync(
    clock,
    "export class Clock { static time() { return { now: 'noon' } } }",
  )

  await vi.waitFor(async () => expect(await read()).toEqual({ now: 'noon' }), {
    timeout: 10_000,
    interval: 100,
  })

  rmSync(clock)

  await vi.waitFor(() => expect(read()).rejects.toThrow('500'), {
    timeout: 10_000,
    interval: 100,
  })
}, 30_000)

test('the build names the class that a file must export', async () => {
  writeFileSync(
    path.join(root, 'app/models/post.ts'),
    'export class Article extends ApplicationModel {}',
  )

  await expect(buildApp()).rejects.toThrow(
    'app/models/post.ts must export a class named Post, as in "export class Post".',
  )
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

  const vitest = path.join(import.meta.dirname, '../node_modules/.bin/vitest')

  const run = spawnSync(vitest, ['run'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  })

  expect(run.stderr).toContain('Error: broken 1')
  expect(run.stderr).toContain('test/broken_test.ts:7:9')
})
