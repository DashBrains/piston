import { afterEach, beforeEach, expect, test } from 'vitest'
import { workerNameForMode } from '../../src/worker-settings.js'
import {
  Application,
  database,
  firstMigration,
  nextMigration,
  version,
  whoami,
} from './application.js'

let app: Application

beforeEach(() => {
  app = new Application()
})

afterEach(() => app.close())

test.each(['development', 'local', 'Staging', 'staging-', 'staging_eu', ''])(
  'rejects %j as the name of an environment before the build',
  async (name) => {
    const result = await app.deploy({ args: [name] })

    expect(result).toEqual({
      status: 1,
      stdout: '',
      stderr: `${JSON.stringify(name)} cannot be the name of an environment. Use lowercase letters, digits and single hyphens, and not development, test or local.`,
    })

    expect(app.calls()).toEqual([])
  },
)

test('takes one environment', async () => {
  expect((await app.deploy({ args: ['staging', 'qa'] })).status).toBe(2)
})

test('keeps production unchanged and accepts options before or after the environment name', async () => {
  app.build({ TOKEN: { type: 'secret' } })
  app.write('secrets.json', { TOKEN: 'synthetic-prod-secret' })

  const prod = await app.deploy({
    args: ['--secrets-file', 'secrets.json', 'production'],
  })

  expect(prod).toEqual({
    status: 0,
    stdout: [
      'Building the production Worker.',
      'Checking the deployment.',
      'Looking up the Cloudflare resources.',
      'Publishing the Worker.',
      'https://blog.example.workers.dev',
    ].join('\n'),
    stderr: '',
  })

  expect(
    JSON.parse(app.read('.cloudflare/output/v1/config.json')).buildContext,
  ).toEqual({ mode: 'production' })

  app.build({ TOKEN: { type: 'secret' } }, { name: 'blog-staging' })

  for (const args of [
    ['--create-resources', '--secrets-file', 'secrets.json', 'staging'],
    ['--create-resources', 'staging', '--secrets-file', 'secrets.json'],
    ['staging', '--create-resources', '--secrets-file', 'secrets.json'],
  ]) {
    const result = await app.deploy({ args })

    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain('Building the staging Worker.')
    expect(result.stdout).toContain('https://blog-staging.example.workers.dev')

    expect(
      JSON.parse(app.read('.cloudflare/output/v1/config.json')).buildContext,
    ).toEqual({ mode: 'staging' })
  }
})

test('builds a staging copy with suffixed resource names, scheduled triggers and function config', async () => {
  app.usePistonBuild()

  app.write('package.json', {
    name: 'blog',
    type: 'module',
    dependencies: {
      '@pistonjs/core': '*',
      '@pistonjs/database': '*',
      '@pistonjs/jobs': '*',
      '@pistonjs/storage': '*',
    },
  })

  app.write(
    `db/migrate/${firstMigration}`,
    'CREATE TABLE posts (id INTEGER PRIMARY KEY);',
  )

  app.write(
    'cloudflare.config.ts',
    `
    import { bindings, defineConfig, defineWorker } from '@pistonjs/cli/config'

    export default defineConfig(({ mode }) => ({
      worker: defineWorker({
        name: 'blog',
        env: {
          CACHE: bindings.kv(),
          TOKEN: bindings.secret(),
          STAGE: bindings.text(mode === 'staging' ? 'staging' : 'production'),
        },
      }),
    }))
    `,
  )

  app.write('secrets.json', { TOKEN: 'synthetic-staging-secret' })

  const result = await app.deploy({
    args: ['staging', '--create-resources', '--secrets-file', 'secrets.json'],
  })

  expect(result).toEqual({
    status: 0,
    stdout: [
      'Building the staging Worker.',
      'Checking the deployment.',
      'Looking up the Cloudflare resources.',
      'Cloudflare resources to create:',
      '  D1 database blog-staging-db',
      '  R2 bucket blog-staging-bucket',
      '  KV namespace blog-staging-cache',
      '  queue blog-staging-jobs',
      '  queue blog-staging-jobs-failed',
      'Applying the database migrations:',
      `  ${firstMigration}`,
      'Publishing the Worker.',
      'https://blog-staging.example.workers.dev',
    ].join('\n'),
    stderr: '',
  })

  const state = app.state()
  const stagingDb = state.d1[0]
  expect(stagingDb?.name).toBe('blog-staging-db')

  expect(state.published).toMatchObject({
    name: 'blog-staging',
    env: {
      DB: { type: 'd1', id: stagingDb?.uuid },
      BUCKET: { type: 'r2', name: 'blog-staging-bucket' },
      CACHE: { type: 'kv', id: 'namespace-1' },
      JOBS: { type: 'queue', name: 'blog-staging-jobs' },
      FAILED_JOBS: { type: 'queue', name: 'blog-staging-jobs-failed' },
      TOKEN: { type: 'secret' },
      STAGE: { type: 'text', value: 'staging' },
    },
    triggers: expect.arrayContaining([
      {
        type: 'queue',
        name: 'blog-staging-jobs',
        maxBatchSize: 1,
        maxRetries: 100,
        deadLetterQueue: 'blog-staging-jobs-failed',
      },
      { type: 'scheduled', schedule: '0 9 * * mon' },
    ]),
  })

  expect(state.applied).toEqual([firstMigration])
}, 45_000)

test('keeps a Worker name that already ends with the mode', async () => {
  app.usePistonBuild()

  app.write(
    'cloudflare.config.ts',
    `
    import { bindings, defineConfig, defineWorker } from '@pistonjs/cli/config'

    export default defineConfig(({ mode }) => ({
      worker: defineWorker({
        name: mode === 'staging' ? 'blog-staging' : 'blog',
        env: {
          STAGE: bindings.text(mode ?? 'unknown'),
        },
      }),
    }))
    `,
  )

  const result = await app.deploy({ args: ['staging', '--create-resources'] })

  expect(result.status, result.stderr).toBe(0)

  expect(app.state().published).toMatchObject({
    name: 'blog-staging',
    env: {
      DB: { type: 'd1' },
      JOBS: { type: 'queue', name: 'blog-staging-jobs' },
      FAILED_JOBS: { type: 'queue', name: 'blog-staging-jobs-failed' },
      STAGE: { type: 'text', value: 'staging' },
    },
  })

  expect(app.state().d1).toMatchObject([{ name: 'blog-staging-db' }])

  expect(app.state().queues).toMatchObject([
    { queue_name: 'blog-staging-jobs' },
    { queue_name: 'blog-staging-jobs-failed' },
  ])
}, 45_000)

test('checks secrets per Worker and names the staging command in prompts and hints', async () => {
  app.build({ TOKEN: { type: 'secret' } }, { name: 'blog-staging' })
  app.prepare({ live: version, secrets: ['TOKEN'] })

  const first = await app.deploy({ args: ['staging'] })
  expect(first.status).toBe(1)

  expect(first.stderr).toBe(
    'Missing Worker secrets: TOKEN. Pass --secrets-file <file> to set secrets on the first deploy.',
  )

  app.prepare({
    workers: {
      blog: version,
      'blog-staging': { id: 'staging-v1', bindings: [] },
    },
    workerSecrets: {
      blog: ['TOKEN'],
      'blog-staging': [],
    },
  })

  const redeploy = await app.deploy({ args: ['staging'] })
  expect(redeploy.status).toBe(1)

  expect(redeploy.stderr).toBe(
    'Missing Worker secrets: TOKEN. Use cf workers secrets update <name> --worker blog-staging --type secret_text or pass --secrets-file <file>.',
  )

  app.build({ SECRET_KEY: { type: 'secret' } }, { name: 'blog-staging' })

  app.prepare({
    workers: { blog: version },
    workerSecrets: { blog: ['SECRET_KEY'] },
  })

  const firstStagingSecret = await app.deploy({ args: ['staging'] })
  expect(firstStagingSecret.status).toBe(1)

  expect(firstStagingSecret.stderr).toBe(
    'Missing Worker secrets: SECRET_KEY. Pass --secrets-file <file> to set secrets on the first deploy. Generate SECRET_KEY with openssl rand -hex 32.',
  )

  app.prepare({
    workers: {
      blog: version,
      'blog-staging': { id: 'staging-v1', bindings: [] },
    },
    workerSecrets: {
      blog: ['SECRET_KEY'],
      'blog-staging': [],
    },
  })

  const laterStagingSecret = await app.deploy({ args: ['staging'] })
  expect(laterStagingSecret.status).toBe(1)

  expect(laterStagingSecret.stderr).toBe(
    'Missing Worker secrets: SECRET_KEY. Use cf workers secrets update <name> --worker blog-staging --type secret_text or pass --secrets-file <file>. Generate SECRET_KEY with openssl rand -hex 32.',
  )

  // Existing inferred resource in CI suggests piston deploy staging.
  app.build({ BUCKET: { type: 'r2' } }, { name: 'blog-staging' })

  app.prepare({
    workers: { blog: version },
    r2: [{ name: 'blog-staging-bucket' }],
  })

  const existing = await app.deploy({
    args: ['staging', '--create-resources'],
  })

  expect(existing.status).toBe(1)

  expect(existing.stderr).toContain(
    'run piston deploy staging once in a terminal and confirm',
  )

  // Publish failure before activation in CI suggests piston deploy staging.
  app.useDatabase(database.uuid)

  const stagingDb = {
    name: 'blog-staging-db',
    uuid: 'bbbbbbbb-0000-4000-8000-000000000002',
  }

  app.build(
    { DB: { type: 'd1', id: stagingDb.uuid } },
    { name: 'blog-staging' },
  )

  app.prepare({
    d1: [database, stagingDb],
    workers: {
      blog: {
        ...version,
        bindings: [{ name: 'DB', type: 'd1', database_id: database.uuid }],
      },
      'blog-staging': { id: 'staging-v1', bindings: [] },
    },
    appliedByDatabase: {},
    publishFailure: 'before',
  })

  const failedPublish = await app.deploy({ args: ['staging'] })
  expect(failedPublish.status).toBe(1)

  expect(failedPublish.stderr).toContain(
    'run piston deploy staging once in a terminal.',
  )
})

function declareProduction(env: object, settings: object = {}): void {
  const worker = {
    name: 'blog',
    compatibilityDate: '2026-12-16',
    env,
    ...settings,
  }

  app.write(
    'cloudflare.config.ts',
    `export default { worker: ${JSON.stringify(worker)} }`,
  )
}

async function expectShared(lines: readonly string[]): Promise<void> {
  const before = app.state()
  const result = await app.deploy({ args: ['staging', '--create-resources'] })

  expect(result.status).toBe(1)

  expect(result.stderr.split('\n').slice(0, -2)).toEqual([
    'Deployment stopped because staging would share these with production:',
    ...lines,
  ])

  // Only the calls of the check are new.
  expect(app.state()).toEqual({ ...before, calls: app.state().calls })
}

test('stops when the configuration gives staging the data of production', async () => {
  const shared = {
    FILES: { type: 'r2', name: 'blog-files' },
    CACHE: { type: 'kv', id: 'kv-prod' },
    EMAILS: { type: 'queue', name: 'emails' },
    POSTGRES: { type: 'hyperdrive', id: 'hd-prod' },
    SEARCH: { type: 'ai-search-namespace', namespace: 'search-prod' },
    EVENTS: { type: 'pipeline', streamId: 'stream-prod' },
    CHAT: { type: 'durable-object', worker: 'chat', exportName: 'Room' },
    VISITS: { type: 'analytics-engine-dataset' },
    // These hold no data of the application.
    FLAGS: { type: 'flagship', id: 'flags' },
    LABEL: { type: 'text', value: 'same' },
    AI: { type: 'ai' },
  }

  declareProduction(
    { ...shared, PRIMARY: { type: 'd1', name: 'posts' } },
    {
      domains: ['www.example.com', 'example.com'],
      exports: { Checkout: { type: 'workflow', name: 'checkout' } },
      triggers: [
        { type: 'queue', name: 'orders', deadLetterQueue: 'orders-failed' },
        { type: 'fetch', pattern: 'example.com/blog/*' },
        { type: 'email', addresses: ['blog@example.com'] },
      ],
    },
  )

  app.build(
    {
      ...shared,
      // Another binding name.
      SECONDARY: { type: 'd1', name: 'posts' },
      ROOM: { type: 'durable-object', worker: 'blog', exportName: 'Room' },
      OTHER: { type: 'worker', worker: 'accounts' },
    },
    {
      name: 'blog-staging',
      domains: [{ hostname: 'www.example.com' }, 'staging.example.com'],
      exports: { Checkout: { type: 'workflow', name: 'checkout' } },
      triggers: [
        { type: 'queue', name: 'orders' },
        { type: 'fetch', pattern: 'example.com/blog/*' },
        { type: 'email', addresses: ['blog@example.com'] },
        { type: 'scheduled', schedule: '0 0 * * *' },
      ],
    },
  )

  await expectShared([
    '  POSTGRES (hyperdrive hd-prod)',
    '  SEARCH (ai-search-namespace search-prod)',
    '  EVENTS (pipeline stream-prod)',
    '  CHAT (durable-object chat/Room)',
    '  VISITS (analytics-engine-dataset VISITS)',
    '  Checkout (workflow checkout)',
    '  triggers (fetch example.com/blog/*)',
    '  triggers (email blog@example.com)',
    '  domains (domain www.example.com)',
    '  SECONDARY (d1 posts)',
    '  FILES (r2 blog-files)',
    '  CACHE (kv kv-prod)',
    '  EMAILS (queue emails)',
    '  triggers (queue orders)',
    '  ROOM (durable-object of blog)',
  ])
})

test('stops when staging uses a resource of the live production Worker', async () => {
  declareProduction({ DB: { type: 'd1' } })

  app.prepare({
    d1: [database],
    r2: [{ name: 'old-files' }],
    queues: [{ queue_name: 'old-queue', queue_id: 'queue' }],
    // Production can be in the middle of a rollout.
    split: true,
    workers: {
      blog: {
        id: 'production',
        bindings: [
          { name: 'DB', type: 'd1', database_id: database.uuid },
          { name: 'CACHE', type: 'kv_namespace', namespace_id: 'kv-live' },
          { name: 'OLD', type: 'r2_bucket', bucket_name: 'old-files' },
          { name: 'WORK', type: 'queue', queue_name: 'old-queue' },
        ],
      },
    },
  })

  app.build(
    {
      DB: { type: 'd1', id: database.uuid },
      CACHE: { type: 'kv', id: 'kv-live' },
      FILES: { type: 'r2', name: 'old-files' },
      EMAILS: { type: 'queue', name: 'old-queue' },
    },
    { name: 'blog-staging' },
  )

  await expectShared([
    `  DB (d1 ${database.uuid})`,
    '  FILES (r2 old-files)',
    '  CACHE (kv kv-live)',
    '  EMAILS (queue old-queue)',
  ])
})

test('stops when production has the same Worker name', async () => {
  declareProduction({}, { name: 'blog-staging' })
  app.build({}, { name: 'blog-staging' })

  const result = await app.deploy({ args: ['staging'] })

  expect(result.stderr).toBe(
    'Production is also named blog-staging in cloudflare.config.ts. Name the Worker without -staging. Piston adds it.',
  )

  expect(app.calls()).toEqual([whoami])
})

test('always adds the environment to a name that no config can vary', () => {
  expect(workerNameForMode('blog-staging', 'staging', true)).toBe(
    'blog-staging',
  )

  expect(workerNameForMode('blog-staging', 'staging', false)).toBe(
    'blog-staging-staging',
  )
})

test('allows the names of production in another account', async () => {
  app.write(
    'cloudflare.config.ts',
    `export default ({ mode }) => ({
      accountId: mode === 'production' ? '1'.repeat(32) : '0'.repeat(32),
      worker: {
        name: 'blog',
        compatibilityDate: '2026-12-16',
        env: { FILES: { type: 'r2', name: 'files' } },
      },
    })`,
  )

  app.build({ FILES: { type: 'r2', name: 'files' } })

  const result = await app.deploy({ args: ['staging', '--create-resources'] })

  expect(result.stderr).toBe('')
  expect(app.state().r2).toEqual([{ name: 'files' }])
})

test('allows two non-production environments to share resources', async () => {
  const stagingDb = {
    name: 'blog-staging-db',
    uuid: 'bbbbbbbb-0000-4000-8000-000000000002',
  }

  app.useDatabase(stagingDb.uuid)

  app.write(
    'cloudflare.config.ts',
    `
    export default ({ mode }: { mode: string | undefined }) => ({
      worker: {
        name: 'blog',
        compatibilityDate: '2026-12-16',
        env: {
          DB:
            mode === 'production'
              ? { type: 'd1', id: ${JSON.stringify(database.uuid)} }
              : { type: 'd1', id: ${JSON.stringify(stagingDb.uuid)} },
        },
      },
    })
    `,
  )

  app.prepare({
    d1: [database, stagingDb],
    appliedByDatabase: { [stagingDb.uuid]: [firstMigration, nextMigration] },
    workers: {
      blog: {
        id: 'prod-v1',
        bindings: [{ name: 'DB', type: 'd1', database_id: database.uuid }],
      },
      'blog-staging': {
        id: 'staging-v1',
        bindings: [{ name: 'DB', type: 'd1', database_id: stagingDb.uuid }],
      },
    },
  })

  app.build({ DB: { type: 'd1', id: stagingDb.uuid } }, { name: 'blog-qa' })

  const result = await app.deploy({ args: ['qa'] })

  expect(result.status, result.stderr).toBe(0)
  expect(result.stdout).toContain('Building the qa Worker.')
  expect(result.stdout).toContain('https://blog-qa.example.workers.dev')
})
