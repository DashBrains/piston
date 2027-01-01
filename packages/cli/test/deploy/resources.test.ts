import { afterEach, beforeEach, expect, test } from 'vitest'
import {
  Application,
  account,
  database,
  firstMigration,
  nextMigration,
  publish,
  version,
  whoami,
  workersList,
} from './application.js'

let app: Application

beforeEach(() => {
  app = new Application()
})

afterEach(() => app.close())

test('creates resources in order, migrates and publishes, then reads existing resources on redeploy', async () => {
  app.useDatabase()
  app.prepare({ d1: [] })

  app.build(
    {
      DB: { type: 'd1' },
      BUCKET: { type: 'r2' },
      CACHE: { type: 'kv' },
      JOBS: { type: 'queue', name: 'blog-jobs' },
      TOKEN: { type: 'secret' },
      LABEL: { type: 'text', value: 'hello' },
    },
    {
      exports: { Store: { type: 'durable-object', storage: 'sqlite' } },
    },
  )

  const original = app.read('worker.json')
  app.write('secrets.json', { TOKEN: 'synthetic-test-value' })

  const first = await app.deploy({
    args: ['--create-resources', '--secrets-file', 'secrets.json'],
  })

  expect(first).toEqual({
    status: 0,
    stdout: [
      'Building the production Worker.',
      'Checking the deployment.',
      'Looking up the Cloudflare resources.',
      'Cloudflare resources to create:',
      '  D1 database blog-db',
      '  R2 bucket blog-bucket',
      '  KV namespace blog-cache',
      '  queue blog-jobs',
      'Applying the database migrations:',
      `  ${firstMigration}`,
      `  ${nextMigration}`,
      'Publishing the Worker.',
      'https://blog.example.workers.dev',
    ].join('\n'),
    stderr: '',
  })

  const created = app.state()
  const uuid = created.d1[0]?.uuid

  expect(created.applied).toEqual([firstMigration, nextMigration])

  expect(created.published).toMatchObject({
    env: {
      DB: { id: uuid },
      BUCKET: { name: 'blog-bucket' },
      CACHE: { id: 'namespace-1' },
      JOBS: { name: 'blog-jobs' },
      TOKEN: { type: 'secret' },
      LABEL: { type: 'text', value: 'hello' },
    },
    exports: { Store: { type: 'durable-object', storage: 'sqlite' } },
  })

  expect(app.read('worker.json')).toBe(original)

  expect(app.calls()).toEqual([
    whoami,
    workersList,
    ['d1', 'list', '--name', 'blog-db', '--page', '1'],
    ['r2', 'buckets', 'list', '--name-contains', 'blog-bucket'],
    ['kv', 'namespaces', 'list', '--page', '1'],
    ['queues', 'list', '--name', 'blog-jobs', '--page', '1'],
    ['d1', 'create', '--name', 'blog-db'],
    ['r2', 'buckets', 'create', '--name', 'blog-bucket'],
    ['kv', 'namespaces', 'create', '--title', 'blog-cache'],
    ['queues', 'create', '--queue-name', 'blog-jobs'],
    ['d1', 'migrations', 'apply', uuid, '--dir', 'db/migrate'],
    [...publish, '--secrets-file', 'secrets.json'],
    workersList,
  ])

  expect(created.calls.slice(1).map((call) => call.account)).toEqual(
    Array(12).fill(account.id),
  )

  app.prepare({ calls: [], secrets: ['TOKEN'] })
  const second = await app.deploy()

  expect(second).toEqual({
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

  expect(app.calls()).toEqual([
    whoami,
    workersList,
    ['workers', 'versions', 'get', created.live?.id, '--worker', 'blog'],
    ['workers', 'secrets', 'list', '--worker', 'blog'],
    ['queues', 'list', '--name', 'blog-jobs', '--page', '1'],
    [
      'd1',
      'query',
      uuid,
      '--sql',
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'd1_migrations'",
    ],
    [
      'd1',
      'query',
      uuid,
      '--sql',
      'SELECT name FROM d1_migrations ORDER BY id',
    ],
    publish,
    workersList,
  ])
})

test('asks once for all missing resources and creates none when refused', async () => {
  app.build({ DB: { type: 'd1' }, BUCKET: { type: 'r2' } })

  const refused = await app.deploy({
    answers: { 'Create these resources? [y/N] ': 'no' },
  })

  expect(refused.status).toBe(1)

  expect(refused.stdout).toContain(
    'Cloudflare resources to create:\n  D1 database blog-db\n  R2 bucket blog-bucket',
  )

  expect(refused.stdout.match(/Create these resources\?/g)).toHaveLength(1)

  expect(refused.stderr).toBe(
    'Deployment cancelled. No resources were created.',
  )

  expect(app.state()).toMatchObject({ d1: [], r2: [] })

  const accepted = await app.deploy({
    answers: { 'Create these resources? [y/N] ': 'yes' },
  })

  expect(accepted.status).toBe(0)

  expect(app.state()).toMatchObject({
    d1: [{ name: 'blog-db' }],
    r2: [{ name: 'blog-bucket' }],
  })
})

test('requires explicit permission for missing resources in CI', async () => {
  app.build({ CACHE: { type: 'kv' } })
  const result = await app.deploy()

  expect(result.status).toBe(1)

  expect(result.stderr).toBe(
    'Cloudflare resources to create:\n  KV namespace blog-cache\nPass --create-resources to create these resources.',
  )

  expect(app.state().kv).toEqual([])
})

test('asks once before reusing inferred names even with --create-resources', async () => {
  app.build({
    DB: { type: 'd1' },
    BUCKET: { type: 'r2' },
    CACHE: { type: 'kv' },
  })

  app.prepare({
    r2: [{ name: 'blog-bucket' }],
    kv: [
      { title: 'unrelated', id: 'one' },
      { title: 'blog-cache', id: 'two' },
    ],
  })

  const existing = [
    'These resources already exist on the account, and this Worker does not use them yet:',
    '  R2 bucket blog-bucket for BUCKET',
    '  KV namespace blog-cache (two) for CACHE',
  ].join('\n')

  const unattended = await app.deploy({ args: ['--create-resources'] })
  expect(unattended.status).toBe(1)

  expect(unattended.stderr).toBe(
    `${existing}\nIf they belong to this application, run piston deploy once in a terminal and confirm, or set these bindings in cloudflare.config.ts: BUCKET (name), CACHE (id).`,
  )

  expect(app.state().d1).toEqual([])

  expect(app.calls()).toContainEqual([
    'kv',
    'namespaces',
    'list',
    '--page',
    '2',
  ])

  const prompt = 'Use them for this application? [y/N] '

  const refused = await app.deploy({
    args: ['--create-resources'],
    answers: { [prompt]: 'no' },
  })

  expect(refused.stdout).toContain(existing)

  expect(refused.stderr).toBe(
    'Deployment cancelled. No resources were created.',
  )

  expect(app.state().d1).toEqual([])

  const allowed = await app.deploy({
    args: ['--create-resources'],
    answers: { [prompt]: 'yes' },
  })

  expect(allowed.status).toBe(0)

  expect(app.state().published).toMatchObject({
    env: { BUCKET: { name: 'blog-bucket' }, CACHE: { id: 'two' } },
  })
})

test('looks up declared names exactly before considering the live resource', async () => {
  app.build({
    DB: { type: 'd1', name: 'shared-db' },
    BUCKET: { type: 'r2', name: 'shared-bucket' },
  })

  app.prepare({
    d1: [
      { name: 'shared-db-other', uuid: 'wrong' },
      { name: 'shared-db', uuid: 'right' },
    ],
    r2: [{ name: 'another-shared-bucket' }, { name: 'shared-bucket' }],
    live: {
      ...version,
      bindings: [{ name: 'DB', type: 'd1', database_id: 'previous-id' }],
    },
  })

  expect((await app.deploy()).status).toBe(0)

  expect(app.calls()).toContainEqual([
    'd1',
    'list',
    '--name',
    'shared-db',
    '--page',
    '2',
  ])

  expect(app.calls()).toContainEqual([
    'r2',
    'buckets',
    'list',
    '--name-contains',
    'shared-bucket',
    '--cursor',
    '1',
  ])

  expect(app.state().published).toMatchObject({
    env: { DB: { id: 'right' }, BUCKET: { name: 'shared-bucket' } },
  })
})

test('names what it created when a later resource fails', async () => {
  app.build({ DB: { type: 'd1' }, BUCKET: { type: 'r2' } })
  app.prepare({ createFailure: true })
  const result = await app.deploy({ args: ['--create-resources'] })

  expect(result.status).toBe(1)

  expect(result.stderr).toBe(
    [
      'cf r2 buckets create failed. Bucket was deleted.',
      'Created before this failure: D1 database blog-db. Run the next deploy in a terminal, where it asks whether to use them.',
    ].join('\n'),
  )

  expect(app.calls().at(-1)?.slice(0, 3)).toEqual(['r2', 'buckets', 'create'])
  expect(app.state().r2).toEqual([])
})

test('creates a queue that only a trigger names', async () => {
  app.build(
    {},
    {
      triggers: [
        { type: 'scheduled', schedule: '0 0 * * *' },
        { type: 'queue', name: 'orders', deadLetterQueue: 'orders-failed' },
      ],
    },
  )

  const unattended = await app.deploy()

  expect(unattended.stderr).toBe(
    'Cloudflare resources to create:\n  queue orders\n  queue orders-failed\nPass --create-resources to create these resources.',
  )

  expect((await app.deploy({ args: ['--create-resources'] })).status).toBe(0)

  expect(app.state().queues).toMatchObject([
    { queue_name: 'orders' },
    { queue_name: 'orders-failed' },
  ])

  expect(app.state().published).toMatchObject({ env: {} })
})

test('stops when the live database is outside the declared jurisdiction', async () => {
  app.useDatabase()
  app.build({ DB: { type: 'd1', jurisdiction: 'eu' } })

  app.prepare({
    live: {
      ...version,
      bindings: [{ name: 'DB', type: 'd1', database_id: database.uuid }],
    },
  })

  const result = await app.deploy()

  expect(result.status).toBe(1)

  expect(result.stderr).toBe(
    'The D1 database of DB exists outside the jurisdiction eu. D1 sets a jurisdiction only when it creates a database. Remove the jurisdiction, or declare the name of another database for DB in cloudflare.config.ts.',
  )

  expect(app.state().applied).toBeUndefined()

  app.prepare({ live: undefined })
  app.build({ DB: { type: 'd1', name: 'blog-db', jurisdiction: 'eu' } })

  // D1 would refuse a second database with this name.
  expect((await app.deploy({ args: ['--create-resources'] })).stderr).toBe(
    result.stderr,
  )

  app.prepare({ d1: [{ ...database, jurisdiction: 'eu' }] })
  expect((await app.deploy()).status).toBe(0)
})

test('stops when two bindings would share a resource by accident', async () => {
  app.build({ DB: { type: 'd1' }, READ_DB: { type: 'd1', name: 'blog-db' } })
  const result = await app.deploy({ args: ['--create-resources'] })

  expect(result.stderr).toBe(
    'The bindings DB and READ_DB would share the name blog-db. Set a name for both in cloudflare.config.ts.',
  )

  expect(app.state().d1).toEqual([])

  app.build({
    DB: { type: 'd1', name: 'blog-db' },
    READ_DB: { type: 'd1', name: 'blog-db' },
  })

  expect((await app.deploy({ args: ['--create-resources'] })).status).toBe(0)
  expect(app.state().d1).toHaveLength(1)
})

test('names a bucket that is too long for R2 before it creates anything', async () => {
  const name = 'a'.repeat(60)
  app.build({ DB: { type: 'd1' }, BUCKET: { type: 'r2' } }, { name })
  const result = await app.deploy({ args: ['--create-resources'] })

  expect(result.stderr).toBe(
    `The bucket name ${name}-bucket has 67 characters. Cloudflare allows 63. Set a shorter name for BUCKET in cloudflare.config.ts.`,
  )

  expect(app.state().d1).toEqual([])
})

test('asks about a queue that Piston named, and not about a declared or a live one', async () => {
  app.usePistonBuild()

  app.prepare({
    live: {
      ...version,
      bindings: [{ name: 'DB', type: 'd1', id: 'current-database' }],
    },
    queues: [
      { queue_name: 'blog-jobs', queue_id: 'declared' },
      { queue_name: 'blog-jobs-failed', queue_id: 'inferred' },
    ],
  })

  const unattended = await app.deploy()
  expect(unattended.status).toBe(1)

  expect(unattended.stderr).toContain(
    'does not use them yet:\n  queue blog-jobs-failed for FAILED_JOBS\n',
  )

  app.prepare({
    live: {
      ...version,
      bindings: [
        { name: 'DB', type: 'd1', id: 'current-database' },
        { name: 'JOBS', type: 'queue', queue_name: 'old-jobs' },
        { name: 'FAILED_JOBS', type: 'queue', queue_name: 'blog-jobs-failed' },
      ],
    },
  })

  const result = await app.deploy()

  expect(result.stderr).toBe('')
  expect(result.status).toBe(0)

  expect(app.state().published).toMatchObject({
    env: {
      DB: { id: 'current-database' },
      JOBS: { name: 'blog-jobs' },
      FAILED_JOBS: { name: 'blog-jobs-failed' },
    },
    triggers: expect.arrayContaining([
      {
        type: 'queue',
        name: 'blog-jobs',
        maxBatchSize: 1,
        maxRetries: 100,
        deadLetterQueue: 'blog-jobs-failed',
      },
    ]),
  })
})

test('asks about a database of another project before reading it', async () => {
  app.useDatabase()
  app.build({ DB: { type: 'd1' } })
  app.prepare({ d1: [database], applied: ['0001_other_project.sql'] })

  const result = await app.deploy({ args: ['--create-resources'] })

  expect(result.stderr).toContain(
    'These resources already exist on the account, and this Worker does not use them yet:',
  )

  expect(app.calls().some((call) => call.includes('query'))).toBe(false)
})
