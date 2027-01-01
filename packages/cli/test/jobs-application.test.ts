import {
  cpSync,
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
import { generateFailedJobFiles } from '../src/generators/index.js'
import { migrate } from '../src/migrations/migrate.js'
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

function configureWorker(options: string, name = 'own'): void {
  writeFileSync(
    path.join(root, 'cloudflare.config.ts'),
    `import { bindings, defineWorker } from '../../../dist/config/index.js'
export default { worker: defineWorker({ name: '${name}', ${options} }) }`,
  )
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
      configureWorker(
        `
        env: {
          LABEL: bindings.json('jobs test'),
          JOBS: bindings.queue({ deliveryDelay: 1 }),
          FAILED_JOBS: bindings.queue({ deliveryDelay: 2 }),
        },
        triggers: [{ type: 'scheduled', schedule: '0 * * * *' }],
      `,
        'custom-jobs-worker',
      )
    } else {
      rmSync(path.join(root, 'config/schedule.ts'))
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
        JOBS: {
          type: 'queue',
          name: `${name}-jobs`,
          ...(custom && { deliveryDelay: 1 }),
        },
        FAILED_JOBS: {
          type: 'queue',
          name: `${name}-jobs-failed`,
          ...(custom && { deliveryDelay: 2 }),
        },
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
        ...(custom
          ? [
              { type: 'scheduled', schedule: '0 6 * * *' },
              { type: 'scheduled', schedule: '0 9 * * mon' },
            ]
          : []),
      ],
    })

    if (!custom) {
      const worker = readFileSync(path.join(root, '.piston/worker.ts'), 'utf8')
      expect(worker).not.toContain('scheduled:')
    }

    server = await preview({ ...settings(), preview: { port: 0 } })
    await expectRetriedJob()
  },
)

test('the built preview sends its deployed cron through the queue', async () => {
  writeFileSync(
    path.join(root, 'cloudflare.config.ts'),
    `export default { worker: {
      name: 'jobs-fixture',
      compatibilityDate: '2026-12-16',
      triggers: [{ type: 'scheduled', schedule: '0 9 * * MON' }],
    } }`,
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
  ) as { triggers: { type: string; schedule?: string }[] }

  expect(config.triggers.filter(({ type }) => type === 'scheduled')).toEqual([
    { type: 'scheduled', schedule: '0 9 * * MON' },
    { type: 'scheduled', schedule: '0 6 * * *' },
  ])

  server = await preview({ ...settings(), preview: { port: 0 } })
  await expectRetriedJob()
  const url = server.resolvedUrls?.local[0]
  const cron = new URL('/cdn-cgi/local/scheduled', url)
  cron.searchParams.set('cron', '0 9 * * MON')

  const response = await fetch(cron)
  expect(response.status, await response.text()).toBe(200)

  await vi.waitFor(
    async () => {
      const result = await fetch(new URL('/jobs', url))
      expect(result.status).toBe(200)
      expect(await result.json()).toContainEqual({ job_id: 42, completed: 1 })
    },
    { timeout: 10_000, interval: 150 },
  )
})

test.each(['JOBS', 'FAILED_JOBS'])(
  'rejects duplicate triggers for %s',
  async (binding) => {
    configureWorker(`env: { ${binding}: bindings.queue({ name: 'work' }) },
    triggers: [{ type: 'queue', name: 'work' }, { type: 'queue', name: 'work' }]`)

    await expect(createBuilder(settings())).rejects.toThrow(
      'The queue work has more than one consumer trigger',
    )
  },
)

test.each(['JOBS', 'FAILED_JOBS'])(
  'requires a queue binding for %s',
  async (binding) => {
    configureWorker(`env: { ${binding}: bindings.kv() }`)

    await expect(createBuilder(settings())).rejects.toThrow(
      `The Worker binding ${binding} must be a queue.`,
    )
  },
)

test('requires different names for the two queue bindings', async () => {
  configureWorker(`env: { JOBS: bindings.queue({ name: 'own-jobs-failed' }) }`)

  await expect(createBuilder(settings())).rejects.toThrow(
    'The Worker bindings JOBS and FAILED_JOBS must use different queues.',
  )
})

test('requires a FailedJob class for a failed queue trigger', async () => {
  configureWorker(`triggers: [{ type: 'queue', name: 'own-jobs-failed' }]`)

  await expect(createBuilder(settings())).rejects.toThrow(
    'The queue own-jobs-failed has a trigger in cloudflare.config.ts, but no FailedJob class reads it.',
  )
})

test('rejects a trigger for a queue that holds no jobs', async () => {
  configureWorker(`triggers: [{ type: 'queue', name: 'webhooks' }]`)

  await expect(createBuilder(settings())).rejects.toThrow(
    'The queue webhooks has a trigger in cloudflare.config.ts',
  )
})

test('rejects an empty queue name', async () => {
  configureWorker(`env: { JOBS: bindings.queue({ name: '' }) }`)

  await expect(createBuilder(settings())).rejects.toThrow(
    'The queue name of JOBS in cloudflare.config.ts is empty.',
  )
})

test.each([
  ['own-jobs', 'maxRetries', 99],
  ['own-jobs', 'maxBatchSize', 2],
  ['own-jobs', 'deadLetterQueue', 'other'],
  ['own-jobs-failed', 'maxRetries', 99],
  ['own-jobs-failed', 'maxBatchSize', 2],
  ['own-jobs-failed', 'deadLetterQueue', 'other'],
])(
  'rejects an override of %s consumer setting %s',
  async (name, setting, value) => {
    writeFileSync(
      path.join(root, 'app/jobs/failed_job.ts'),
      'export class FailedJob { static record(): void {} }\n',
    )

    configureWorker(
      `triggers: [{ type: 'queue', name: '${name}', ${setting}: ${JSON.stringify(value)} }]`,
    )

    await expect(createBuilder(settings())).rejects.toThrow(
      `The queue ${name} cannot override ${setting}.`,
    )
  },
)

test.each([
  ['default failed queue', '', 'a'.repeat(52)],
  [
    'declared JOBS',
    `env: { JOBS: bindings.queue({ name: '${'a'.repeat(64)}' }) }`,
    'own',
  ],
  [
    'declared FAILED_JOBS',
    `env: { FAILED_JOBS: bindings.queue({ name: '${'a'.repeat(64)}' }) }`,
    'own',
  ],
])('enforces the name limit on the %s', async (_, options, worker) => {
  configureWorker(options, worker)

  await expect(createBuilder(settings())).rejects.toThrow(
    'has 64 characters. Cloudflare allows 63',
  )
})

async function setupFailedJobsApp(): Promise<void> {
  mkdirSync(path.join(root, 'app/models'), { recursive: true })

  writeFileSync(
    path.join(root, 'app/models/application_model.ts'),
    'export class ApplicationModel extends Model {}\n',
  )

  writeFileSync(
    path.join(root, 'app/jobs/flaky_job.ts'),
    [
      "import { env } from 'cloudflare:workers'",
      "import * as z from 'zod'",
      '',
      'export class FlakyJob extends ApplicationJob.args({ id: z.int() }) {',
      '  static override retries = 0',
      '',
      '  async perform(): Promise<void> {',
      '    const flag = await env.DB.prepare(',
      '      "SELECT should_fail FROM flaky_flags WHERE id = 1",',
      '    ).first<{ should_fail: number }>()',
      '',
      '    if (flag?.should_fail === 1) {',
      "      throw new Error('Upstream unavailable.')",
      '    }',
      '',
      '    await env.DB.prepare(',
      '      "INSERT INTO job_runs (job_id, completed) VALUES (?, 1)",',
      '    )',
      '      .bind(this.args.id)',
      '      .run()',
      '  }',
      '}',
      '',
    ].join('\n'),
  )

  writeFileSync(
    path.join(root, 'config/routes.ts'),
    [
      'export default routes((r) => {',
      "  r.post('/flaky/:id', async (c) => {",
      '    await c.env.DB.exec(',
      "      'CREATE TABLE IF NOT EXISTS job_runs (seq INTEGER PRIMARY KEY, job_id INTEGER NOT NULL, completed INTEGER NOT NULL DEFAULT 0); CREATE TABLE IF NOT EXISTS flaky_flags (id INTEGER PRIMARY KEY, should_fail INTEGER NOT NULL);',",
      '    )',
      '    await c.env.DB.prepare(',
      "      'INSERT OR REPLACE INTO flaky_flags (id, should_fail) VALUES (1, 1)',",
      '    ).run()',
      "    await FlakyJob.later({ id: Number(c.req.param('id')) })",
      '    return c.body(null, 202)',
      '  })',
      '',
      "  r.get('/failed-jobs', async (c) => {",
      "    return c.json(await FailedJob.order('id'))",
      '  })',
      '',
      "  r.post('/failed-jobs/:id/retry', async (c) => {",
      '    await c.env.DB.prepare(',
      "      'UPDATE flaky_flags SET should_fail = 0 WHERE id = 1',",
      '    ).run()',
      "    const failed = await FailedJob.find(c.req.param('id'))",
      '    await failed.retry()',
      '    return c.body(null, 202)',
      '  })',
      '',
      "  r.get('/jobs', async (c) => {",
      '    const { results } = await c.env.DB.prepare(',
      "      'SELECT job_id, completed FROM job_runs ORDER BY seq',",
      '    ).all()',
      '    return c.json(results)',
      '  })',
      '})',
      '',
    ].join('\n'),
  )

  await generateFailedJobFiles(root, {})
  await migrate(root)
}

async function expectFailedJobRecordedAndRetried(): Promise<void> {
  const url = server?.resolvedUrls?.local[0]

  if (url === undefined) throw new Error('The server is not listening.')

  const triggered = await fetch(new URL('/flaky/7', url), { method: 'POST' })
  expect(triggered.status).toBe(202)

  let failedId = 0

  await vi.waitFor(
    async () => {
      const response = await fetch(new URL('/failed-jobs', url))
      expect(response.status).toBe(200)

      const records = (await response.json()) as {
        id: number
        job: string
        args: string
        errorName: string
        errorMessage: string
        attempts: number
      }[]

      expect(records).toHaveLength(1)

      expect(records[0]).toMatchObject({
        job: 'FlakyJob',
        args: '{"id":7}',
        errorName: 'Error',
        errorMessage: 'Upstream unavailable.',
        attempts: 1,
      })

      failedId = records[0]?.id ?? 0
    },
    { timeout: 15_000, interval: 150 },
  )

  const retried = await fetch(new URL(`/failed-jobs/${failedId}/retry`, url), {
    method: 'POST',
  })

  expect(retried.status).toBe(202)

  await vi.waitFor(
    async () => {
      const failed = await fetch(new URL('/failed-jobs', url))
      expect(await failed.json()).toEqual([])

      const runs = await fetch(new URL('/jobs', url))
      expect(await runs.json()).toEqual([{ job_id: 7, completed: 1 }])
    },
    { timeout: 15_000, interval: 150 },
  )
}

test('the dev server records a failed job through the queue and retries it', async () => {
  await setupFailedJobsApp()

  const dev = await createServer({ ...settings(), server: { port: 0 } })
  server = dev
  await dev.listen()

  await expectFailedJobRecordedAndRetried()
}, 30_000)

test('the built Worker merges custom consumers, records failed jobs and retries them', async () => {
  const jobs = `${'a'.repeat(51)}-jobs-failed`
  const failed = 'shop-failures'

  configureWorker(
    `
    env: {
      JOBS: bindings.queue({ name: '${jobs}', deliveryDelay: 1 }),
      FAILED_JOBS: bindings.queue({ name: '${failed}', deliveryDelay: 2 }),
    },
    triggers: [
      { type: 'queue', name: '${jobs}', maxConcurrency: 3, retryDelay: 0, maxBatchTimeout: 1, maxRetries: 100, maxBatchSize: 1, deadLetterQueue: '${failed}' },
      { type: 'queue', name: '${failed}', maxConcurrency: 4, retryDelay: 2, maxBatchTimeout: 3 },
    ],
  `,
    'a'.repeat(52),
  )

  await setupFailedJobsApp()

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
  ) as { env: object; triggers: { type: string }[] }

  expect(config.env).toMatchObject({
    JOBS: { type: 'queue', name: jobs, deliveryDelay: 1 },
    FAILED_JOBS: { type: 'queue', name: failed, deliveryDelay: 2 },
  })

  expect(config.triggers.filter(({ type }) => type === 'queue')).toEqual([
    {
      type: 'queue',
      name: jobs,
      maxRetries: 100,
      maxBatchSize: 1,
      deadLetterQueue: failed,
      maxConcurrency: 3,
      retryDelay: 0,
      maxBatchTimeout: 1,
    },
    {
      type: 'queue',
      name: failed,
      maxRetries: 100,
      maxBatchSize: 1,
      maxConcurrency: 4,
      retryDelay: 2,
      maxBatchTimeout: 3,
    },
  ])

  server = await preview({ ...settings(), preview: { port: 0 } })
  await expectFailedJobRecordedAndRetried()
}, 30_000)
