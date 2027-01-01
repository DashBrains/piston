import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import path from 'node:path'
import {
  type Plugin,
  type PreviewServer,
  type ViteDevServer,
  createBuilder,
  createServer,
  preview,
} from 'vite'
import { afterEach, expect, test } from 'vitest'
import { piston } from '../src/vite/index.js'

const fixtures = path.join(import.meta.dirname, 'fixtures')
let root = ''
let server: ViteDevServer | PreviewServer | undefined

afterEach(async () => {
  await server?.close()
  server = undefined

  if (root !== '') rmSync(root, { recursive: true })

  root = ''
})

function settings(
  fixture: string,
  entries: readonly string[],
  plugins: Plugin[] = [],
) {
  root = mkdtempSync(path.join(fixtures, 'copy-errors-'))

  for (const entry of entries) {
    cpSync(path.join(fixtures, fixture, entry), path.join(root, entry), {
      recursive: true,
    })
  }

  return {
    root,
    configFile: false as const,
    logLevel: 'silent' as const,
    plugins: [...piston(), ...plugins],
  }
}

async function request(
  address: string,
  accept = 'text/html',
): Promise<Response> {
  const base = server?.resolvedUrls?.local[0]

  if (base === undefined) throw new Error('The server is not listening.')

  return fetch(new URL(address, base), { headers: { accept } })
}

test('Vite development shows escaped 500 details only in the browser page', async () => {
  const config = settings('errors', [
    'app',
    'config',
    'package.json',
    'tsconfig.json',
  ])

  const dev = await createServer({ ...config, server: { port: 0 } })
  server = dev
  await dev.listen()

  const response = await request('/crash')
  const page = await response.text()

  expect(response.status).toBe(500)
  expect(page).toContain('<h2>TypeError</h2>')
  expect(page).toContain('Private crash details.')
  expect(page).toContain('Stack trace')
  expect(page).toContain('AccountsController.crash')
  expect(page).toContain('Private cause &lt;script&gt;.')
  expect(page).not.toContain('Application error 500')

  const json = await request('/crash', '*/*')
  expect(json.status).toBe(500)

  expect(await json.json()).toEqual({
    error: { code: 'internal_error', message: 'Internal server error.' },
  })
})

test('Vite in any other mode does not show the details', async () => {
  const config = settings('errors', [
    'app',
    'config',
    'package.json',
    'tsconfig.json',
  ])

  const dev = await createServer({
    ...config,
    mode: 'staging',
    server: { port: 0 },
  })

  server = dev
  await dev.listen()

  const response = await request('/crash')

  expect(response.status).toBe(500)
  expect(await response.text()).not.toContain('Private')
})

test('a production build keeps class names and omits development details', async () => {
  const chunks: string[] = []

  const inspect: Plugin = {
    name: 'inspect-error-bundle',
    generateBundle(_options, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type === 'chunk') chunks.push(output.code)
      }
    },
  }

  const config = settings(
    'errors',
    ['app', 'config', 'package.json', 'tsconfig.json', 'public'],
    [inspect],
  )

  const builder = await createBuilder({
    ...config,
    mode: 'development',
    build: { minify: true },
  })

  await builder.buildApp()
  server = await preview({ ...config, preview: { port: 0 } })

  expect(chunks.length).toBeGreaterThan(0)

  const compressed = await request('/compressed')
  expect(await compressed.text()).toBe('Compressed once')
  expect(chunks.some((chunk) => chunk.includes('Stack trace'))).toBe(false)

  const response = await request('/crash')
  const page = await response.text()

  expect(response.status).toBe(500)
  expect(page).toContain('Application error 500')
  expect(page).not.toContain('Private')

  const custom = await request('/plan/starter', '*/*')
  expect(custom.status).toBe(402)

  expect(await custom.json()).toMatchObject({
    error: { code: 'plan_limit_reached' },
  })

  expect(await (await request('/example.txt')).text()).toBe(
    'This file exists.\n',
  )

  expect((await request('/missing.css')).status).toBe(404)
})

test('the error handling of a JSON-only Worker does not bundle JSX', async () => {
  const modules = new Set<string>()

  const inspect: Plugin = {
    name: 'inspect-json-bundle',
    generateBundle(_options, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') continue

        for (const [id, { renderedLength }] of Object.entries(output.modules)) {
          if (renderedLength > 0) modules.add(id)
        }
      }
    },
  }

  const config = settings(
    'routing',
    ['app', 'config', 'package.json', 'tsconfig.json'],
    [inspect],
  )

  const builder = await createBuilder(config)
  await builder.buildApp()

  expect([...modules].some((id) => id.includes('/core/dist/errors/'))).toBe(
    true,
  )

  // Hono's HTML helper uses a symbol from JSX constants without the renderer.
  expect(
    [...modules].filter(
      (id) =>
        id.includes('/hono/dist/jsx/') && !id.endsWith('/jsx/constants.js'),
    ),
  ).toEqual([])
})
