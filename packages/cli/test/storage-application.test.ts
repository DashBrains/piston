import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { type PreviewServer, createBuilder, preview } from 'vite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { z } from 'zod'
import { writeTypes } from '../src/autoload/index.js'
import { piston } from '../src/vite/index.js'
import { bin, fixtures, runPiston } from './support/models-fixture.js'

const pluginPath = path.join(import.meta.dirname, '../dist/vite/index.js')
const databaseId = '99ee0e75-d94f-4acd-a4de-2417a8079f55'

let root = ''
let server: PreviewServer | undefined
const runningProcesses: ChildProcess[] = []

beforeEach(() => {
  root = mkdtempSync(path.join(fixtures, 'copy-storage-'))
  const fixture = path.join(fixtures, 'storage')

  for (const entry of ['app', 'config', 'package.json', 'tsconfig.json']) {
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

function read(file: string): string {
  return readFileSync(path.join(root, file), 'utf8')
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
    url,
    async stop(signal: NodeJS.Signals = 'SIGINT') {
      if (child.exitCode !== null) return child.exitCode

      child.kill(signal)
      const [code] = (await once(child, 'close')) as [number | null]

      return code
    },
  }
}

async function putBlob(baseUrl: string, key: string, body: string) {
  const response = await fetch(new URL(`/blobs/${key}`, baseUrl), {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ body }),
  })

  if (!response.ok) throw new Error(`PUT answered ${response.status}.`)

  return response.json()
}

async function getBlob(baseUrl: string, key: string) {
  const response = await fetch(new URL(`/blobs/${key}`, baseUrl))

  if (!response.ok) throw new Error(`GET answered ${response.status}.`)

  return z
    .object({ key: z.string(), body: z.string() })
    .parse(await response.json())
}

test('piston dev provides the BUCKET binding without configuration', async () => {
  const dev = await startDevProcess(root)

  try {
    expect(await putBlob(dev.url, 'dev.txt', 'from dev')).toEqual({
      key: 'dev.txt',
      size: 8,
    })

    expect(await getBlob(dev.url, 'dev.txt')).toEqual({
      key: 'dev.txt',
      body: 'from dev',
    })
  } finally {
    await dev.stop()
  }
})

test.each([false, true])(
  'production build and preview provide BUCKET with custom config %s',
  async (configured) => {
    if (configured) {
      writeFileSync(
        path.join(root, 'cloudflare.config.ts'),
        `export default {
  worker: {
    name: 'custom-storage-worker',
    compatibilityDate: '2026-12-16',
    env: {
      DB: { type: 'd1', name: 'shop-data', id: '${databaseId}' },
      BUCKET: { type: 'r2', name: 'existing-bucket' },
    },
  },
}
`,
      )
    }

    const builder = await createBuilder(settings())
    await builder.buildApp()

    const config = JSON.parse(
      read('.cloudflare/output/v1/workers/default/worker.config.json'),
    ) as { env: { DB: unknown; BUCKET: unknown } }

    expect(config.env.DB).toEqual(
      configured
        ? { type: 'd1', name: 'shop-data', id: databaseId }
        : { type: 'd1' },
    )

    expect(config.env.BUCKET).toEqual(
      configured ? { type: 'r2', name: 'existing-bucket' } : { type: 'r2' },
    )

    server = await preview({ ...settings(), preview: { port: 0 } })
    const url = server.resolvedUrls?.local[0]

    if (url === undefined) {
      throw new Error('The preview server is not listening.')
    }

    expect(await putBlob(url, 'prod.txt', 'from preview')).toEqual({
      key: 'prod.txt',
      size: 12,
    })

    expect(await getBlob(url, 'prod.txt')).toEqual({
      key: 'prod.txt',
      body: 'from preview',
    })
  },
)

test('rejects a declared BUCKET binding that is not an R2 bucket', async () => {
  writeFileSync(
    path.join(root, 'cloudflare.config.ts'),
    `export default {
  worker: {
    name: 'bad-storage-worker',
    compatibilityDate: '2026-12-16',
    env: {
      BUCKET: { type: 'kv' },
    },
  },
}
`,
  )

  await expect(createBuilder(settings())).rejects.toThrow(
    'The Worker binding BUCKET must be an R2 bucket.',
  )
})

test('seeds and their jobs generate public file URLs in the local Worker', async () => {
  const app = JSON.parse(read('package.json')) as {
    dependencies: Record<string, string>
  }

  app.dependencies['@pistonjs/jobs'] = 'workspace:*'
  writeFileSync(path.join(root, 'package.json'), JSON.stringify(app))

  cpSync(path.join(fixtures, 'storage', 'db'), path.join(root, 'db'), {
    recursive: true,
  })

  mkdirSync(path.join(root, 'app/jobs'))

  writeFileSync(
    path.join(root, 'app/jobs/record_note_url_job.ts'),
    `import { z } from 'zod'

export class RecordNoteUrlJob extends Job.args({ id: z.number() }) {
  async perform() {
    const invoice = await Invoice.find(this.args.id)
    await bucket().put('from-job.txt', invoice.note?.url() ?? '')
  }
}
`,
  )

  writeFileSync(
    path.join(root, 'db/seeds.ts'),
    `const invoice = await Invoice.create({
  number: '1',
  pdf: new File(['%PDF-1.4'], 'invoice.pdf', { type: 'application/pdf' }),
  note: new File(['from seed'], 'note.txt', { type: 'text/plain' }),
})
await bucket().put('from-seed.txt', invoice.note?.url() ?? '')
await RecordNoteUrlJob.later({ id: invoice.id })
`,
  )

  const migration = await runPiston(root, ['db', 'migrate'])
  expect(migration.status, migration.stderr).toBe(0)

  expect(await runPiston(root, ['db', 'seed'], 45_000)).toEqual({
    status: 0,
    stdout: 'Seeded database from db/seeds.ts.',
    stderr: '',
  })

  const builder = await createBuilder(settings())
  await builder.buildApp()
  server = await preview({ ...settings(), preview: { port: 0 } })
  const url = server.resolvedUrls?.local[0]

  if (url === undefined) throw new Error('The preview server is not listening.')

  const seeded = await getBlob(url, 'from-seed.txt')
  expect(seeded.body).toMatch(/^\/media\/invoices\/note\//)

  expect(await getBlob(url, 'from-job.txt')).toEqual({
    key: 'from-job.txt',
    body: seeded.body,
  })

  const publicResponse = await fetch(new URL(seeded.body, url))
  expect(publicResponse.status).toBe(200)
  expect(await publicResponse.text()).toBe('from seed')
})

test('db migrate, db seed and piston dev share the configured D1 and R2 state', async () => {
  const manifest = JSON.parse(read('package.json')) as {
    dependencies: Record<string, string>
  }

  manifest.dependencies['@pistonjs/jobs'] = 'workspace:*'
  writeFileSync(path.join(root, 'package.json'), JSON.stringify(manifest))

  function configureResources(worker: string, database: string): void {
    writeFileSync(
      path.join(root, 'cloudflare.config.ts'),
      `
import { bindings, defineWorker } from '../../../dist/config/index.js'

export default { worker: defineWorker({
  name: '${worker}',
  env: {
    DB: bindings.d1({ name: '${database}', id: '${databaseId}' }),
    BUCKET: bindings.r2({ name: 'shop-files' }),
    JOBS: bindings.queue({ name: 'shop-work' }),
    FAILED_JOBS: bindings.queue({ name: 'shop-failures' }),
  },
}) }
`,
    )
  }

  mkdirSync(path.join(root, 'db/migrate'), { recursive: true })

  writeFileSync(
    path.join(root, 'db/migrate/20261231000000_create_products.sql'),
    'CREATE TABLE products (name TEXT NOT NULL);',
  )

  writeFileSync(
    path.join(root, 'db/seeds.ts'),
    `
import { env } from 'cloudflare:workers'

await env.DB.prepare("INSERT INTO products VALUES ('Pencil')").run()
await bucket().put('seeded.txt', 'shop inventory')
`,
  )

  writeFileSync(
    path.join(root, 'config/routes.ts'),
    `
export default routes((r) => {
  r.get('/blobs/:key', BlobsController, 'show')
  r.get('/products', async (c) => {
    const { results } = await c.env.DB.prepare('SELECT name FROM products').all()
    return c.json(results)
  })
})
`,
  )

  configureResources('shop-migrations', 'shop-original-data')

  expect(await runPiston(root, ['db', 'migrate'])).toEqual({
    status: 0,
    stdout: 'Applied 20261231000000_create_products.sql',
    stderr: '',
  })

  configureResources('shop', 'shop-data')

  expect(await runPiston(root, ['db', 'seed'])).toEqual({
    status: 0,
    stdout: 'Seeded database from db/seeds.ts.',
    stderr: '',
  })

  expect(await runPiston(root, ['db', 'migrate'])).toEqual({
    status: 0,
    stdout: 'No pending migrations.',
    stderr: '',
  })

  configureResources('shop-dev', 'shop-data')
  const dev = await startDevProcess(root)

  try {
    const products = await fetch(new URL('/products', dev.url))
    expect(products.status).toBe(200)
    expect(await products.json()).toEqual([{ name: 'Pencil' }])

    expect(await getBlob(dev.url, 'seeded.txt')).toEqual({
      key: 'seeded.txt',
      body: 'shop inventory',
    })
  } finally {
    await dev.stop()
  }
})

test('storage without database autoloads bucket and publicFiles without model fields', async () => {
  for (const folder of ['app/models', 'app/objects']) {
    rmSync(path.join(root, folder), { recursive: true })
  }

  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: 'storage-only',
      private: true,
      type: 'module',
      dependencies: {
        '@pistonjs/core': 'workspace:*',
        '@pistonjs/storage': 'workspace:*',
      },
    }),
  )

  await writeTypes(root)
  const names = read('.piston/names.ts')
  expect(names).toContain("'@pistonjs/storage'")
  expect(names).toContain('BUCKET: R2Bucket')
  expect(names).toMatch(/export import publicFiles = module\d+\.publicFiles/)
  expect(names).not.toContain('@pistonjs/storage/fields')
  expect(names).not.toContain('StoredFile')
  expect(names).not.toContain('DB: D1Database')
})

test('aliases R2Bucket in Env when the application defines a class named R2Bucket', async () => {
  writeFileSync(
    path.join(root, 'app/models/r2_bucket.ts'),
    'export class R2Bucket { static label = "app" }\n',
  )

  writeFileSync(
    path.join(root, 'app/controllers/blobs_controller.ts'),
    `import { env } from 'cloudflare:workers'

export class BlobsController extends ApplicationController {
  async show() {
    const object = await env.BUCKET.get('key')

    return { label: R2Bucket.label, hasObject: object !== null }
  }

  async update() {
    await env.BUCKET.put('key', 'value')

    return { ok: true }
  }
}
`,
  )

  await writeTypes(root)
  const names = read('.piston/names.ts')
  expect(names).toContain('BUCKET: CloudflareR2Bucket')

  const packages = path.join(import.meta.dirname, '..')

  const bins = [packages, path.join(packages, '../..')].map((folder) =>
    path.join(folder, 'node_modules/.bin'),
  )

  const check = spawnSync('tsc', ['--noEmit'], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      NO_COLOR: '1',
      PATH: [...bins, process.env.PATH].join(path.delimiter),
    },
    timeout: 25_000,
  })

  expect(check.status, check.stdout + check.stderr).toBe(0)
})
