import {
  cpSync,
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

const fixtures = path.join(import.meta.dirname, 'fixtures')
let root = ''
let server: ViteDevServer | PreviewServer | undefined

beforeEach(() => {
  root = mkdtempSync(path.join(fixtures, 'copy-jobs-'))
  const fixture = path.join(fixtures, 'jobs')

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

function settings() {
  return {
    root,
    configFile: false as const,
    logLevel: 'silent' as const,
    plugins: [piston()],
  }
}

async function expectRetriedJob(): Promise<void> {
  const url = server?.resolvedUrls?.local[0]

  if (url === undefined) throw new Error('The server is not listening.')

  const response = await fetch(new URL('/jobs/1?retry=1', url), {
    method: 'POST',
  })

  expect(response.status).toBe(202)

  await vi.waitFor(
    async () => {
      const result = await fetch(new URL('/jobs', url))
      expect(result.status).toBe(200)

      expect(await result.json()).toEqual([
        { job_id: 1, completed: 0 },
        { job_id: 1, completed: 1 },
      ])
    },
    { timeout: 15_000, interval: 150 },
  )
}

test('the dev server delivers and retries a job from an HTTP request', async () => {
  const dev = await createServer({ ...settings(), server: { port: 0 } })
  server = dev
  await dev.listen()

  await expectRetriedJob()
})

test.each([false, true])(
  'the built Worker delivers and retries a job (custom name: %s)',
  async (custom) => {
    if (custom) {
      writeFileSync(
        path.join(root, 'cloudflare.config.ts'),
        `export default { worker: {
        name: 'custom-jobs-worker',
        compatibilityDate: '2026-12-16',
        env: { LABEL: { type: 'json', value: 'jobs test' } },
        triggers: [{ type: 'scheduled', schedule: '0 * * * *' }],
      } }`,
      )
    }

    const builder = await createBuilder(settings())
    await builder.buildApp()

    const name = custom ? 'custom-jobs-worker' : 'jobs-fixture'

    const config = JSON.parse(
      readFileSync(
        path.join(
          root,
          '.cloudflare/output/v1/workers/default/worker.config.json',
        ),
        'utf8',
      ),
    )

    expect(config).toMatchObject({
      name,
      env: {
        DB: { type: 'd1' },
        JOBS: { type: 'queue', name: `${name}-jobs` },
        FAILED_JOBS: { type: 'queue', name: `${name}-jobs-failed` },
        ...(custom && { LABEL: { type: 'json', value: 'jobs test' } }),
      },
      triggers: [
        ...(custom ? [{ type: 'scheduled', schedule: '0 * * * *' }] : []),
        {
          type: 'queue',
          name: `${name}-jobs`,
          maxRetries: 100,
          maxBatchSize: 1,
          deadLetterQueue: `${name}-jobs-failed`,
        },
      ],
    })

    server = await preview({ ...settings(), preview: { port: 0 } })
    await expectRetriedJob()
  },
)

test('refuses a binding that Piston sets itself', async () => {
  writeFileSync(
    path.join(root, 'cloudflare.config.ts'),
    `export default { worker: {
      name: 'own',
      compatibilityDate: '2026-12-16',
      env: { JOBS: { type: 'queue', name: 'mine' } },
    } }`,
  )

  await expect(createServer(settings())).rejects.toThrow(
    'Piston sets the JOBS binding',
  )
})

test('names the limit when the Worker name is too long for its queues', async () => {
  writeFileSync(
    path.join(root, 'cloudflare.config.ts'),
    `export default { worker: {
      name: '${'a'.repeat(52)}',
      compatibilityDate: '2026-12-16',
    } }`,
  )

  await expect(createServer(settings())).rejects.toThrow(
    'has 64 characters. Cloudflare allows 63',
  )
})
