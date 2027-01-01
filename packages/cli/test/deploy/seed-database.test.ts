import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { deployedSeedConfig } from '../../src/database/deployed-seed-config.js'
import { runSeeds, startSeedServer } from '../../src/database/seed.js'
import { seedDeployedDatabase } from '../../src/deploy/seed-database.js'
import { terminal } from '../../src/deploy/terminal.js'
import {
  Application,
  account,
  database,
  firstMigration,
  nextMigration,
  version,
} from './application.js'

let app: Application

beforeEach(() => {
  app = new Application()
  app.useDatabase()
  app.write('db/seeds.ts', 'throw new Error("Seed should not run.")')

  app.prepare({
    workers: {
      'blog-staging': {
        ...version,
        bindings: [{ name: 'DB', type: 'd1', database_id: database.uuid }],
      },
    },
    applied: [firstMigration, nextMigration],
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  app.close()
})

test('deployed seed requires confirmation, and --yes needs an environment', async () => {
  const unknown = await app.run(['db', 'seed', 'staging', '--force'])
  expect(unknown.status).toBe(2)

  const localYes = await app.run(['db', 'seed', '--yes'])
  expect(localYes.status).toBe(2)
  expect(localYes.stderr).toContain('--yes needs an environment.')
  expect(app.calls()).toEqual([])

  const noninteractive = await app.run(['db', 'seed', 'staging'])

  expect(noninteractive).toEqual({
    status: 1,
    stdout: `Run db/seeds.ts against D1 database ${database.name} in staging.`,
    stderr: 'Pass --yes to seed a deployed database without a terminal.',
  })

  const cancelled = await app.run(['db', 'seed', 'staging'], {
    answers: { 'Seed this database? [y/N]': 'n' },
  })

  expect(cancelled.status).toBe(1)
  expect(cancelled.stdout.match(/Seed this database\?/g)).toHaveLength(1)
  expect(cancelled.stderr).toBe('Cancelled. The seed did not run.')
})

test('deployed seed refuses pending migrations even with --yes', async () => {
  app.prepare({ applied: [firstMigration] })

  expect(await app.run(['db', 'seed', 'staging', '--yes'])).toEqual({
    status: 1,
    stdout: '',
    stderr: '1 pending migration. Run piston db migrate staging first.',
  })

  expect(app.state().applied).toEqual([firstMigration])
})

test('deployed seed gives the runner the selected account and live D1 ID after confirmation', async () => {
  vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', undefined)
  vi.stubEnv('CLOUDFLARE_API_TOKEN', undefined)
  vi.spyOn(terminal, 'interactive', 'get').mockReturnValue(true)
  vi.spyOn(terminal, 'write').mockImplementation(() => {})
  const ask = vi.spyOn(terminal, 'ask').mockResolvedValue('yes')

  const run =
    vi.fn<
      (
        root: string,
        target: { account: string; environment: string; databaseId: string },
      ) => Promise<void>
    >()

  await seedDeployedDatabase(app.root, 'staging', false, run)
  expect(ask).toHaveBeenCalledExactlyOnceWith('Seed this database? [y/N] ')

  expect(run).toHaveBeenCalledExactlyOnceWith(app.root, {
    account: account.id,
    environment: 'staging',
    databaseId: database.uuid,
  })

  ask.mockClear()
  await seedDeployedDatabase(app.root, 'staging', true, run)
  expect(ask).not.toHaveBeenCalled()
  expect(run).toHaveBeenCalledTimes(2)
})

test('only the selected D1 binding is remote in the proxy configuration', () => {
  const worker = {
    name: 'blog-staging',
    entrypoint: '.piston/seed-worker.js',
    compatibilityDate: '2026-12-16',
    env: {
      DB: { type: 'd1', id: 'configured-db' },
      SITE: { type: 'text', value: 'staging.example.com' },
      SECOND_DB: { type: 'd1', id: 'other-db', dev: { remote: true } },
      PHOTOS: { type: 'r2', name: 'images', dev: { remote: true } },
      SECRET_KEY: { type: 'secret' },
    },
  } as const

  expect(
    deployedSeedConfig(
      { worker },
      worker,
      {
        name: 'piston-seed-test',
        account: account.id,
        environment: 'staging',
        databaseId: database.uuid,
        remoteBindings: true,
      },
      new Set(),
    ),
  ).toEqual({
    config: {
      accountId: account.id,
      worker: {
        name: 'piston-seed-test',
        entrypoint: worker.entrypoint,
        compatibilityDate: worker.compatibilityDate,
        env: {
          DB: { type: 'd1', id: database.uuid, dev: { remote: true } },
          SITE: { type: 'text', value: 'staging.example.com' },
        },
      },
    },
    refused: { SECOND_DB: 'd1', PHOTOS: 'r2' },
  })
})

test('deployed seed in workerd reads mode text and D1, refuses other bindings and prints its output and source error', async () => {
  app.write('package.json', {
    name: 'blog',
    type: 'module',
    dependencies: {
      '@pistonjs/core': '*',
      '@pistonjs/database': '*',
      '@pistonjs/jobs': '*',
      '@pistonjs/objects': '*',
      '@pistonjs/storage': '*',
    },
  })

  app.write(
    'cloudflare.config.ts',
    `
    import { bindings } from '@cloudflare/config/public'
    export default ({ mode }) => ({ worker: { name: 'blog', compatibilityDate: '2026-12-16', env: {
      SITE: bindings.text(mode), SECRET_KEY: bindings.secret(),
      CACHE: bindings.kv(), SIGN_IN_LIMIT: bindings.rateLimit({ namespace: '1001', simple: { limit: 10, period: 60 } }),
    } } })
  `,
  )

  app.write(
    '.dev.vars.staging',
    'SECRET_KEY=local-secret-that-must-not-reach-seeds\nSITE=local-site\n',
  )

  app.write(
    'app/objects/counter.ts',
    'export class Counter extends DurableObject { count() { return 1 } }',
  )

  app.write(
    'app/objects/shop.ts',
    'export class Shop extends DurableObject { static lookup = ["name"] as const }',
  )

  app.write(
    'app/jobs/example_job.ts',
    'export class ExampleJob extends Job { async perform() {} }',
  )

  const lines = [
    "import { env } from 'cloudflare:workers'",
    "if (env.SITE !== 'staging' || env.SECRET_KEY !== undefined) throw new Error('Wrong seed settings')",
    "await env.DB.prepare('CREATE TABLE registered_objects (id INTEGER PRIMARY KEY)').run()",
    "await env.DB.prepare('CREATE TABLE posts (title TEXT)').run()",
    "await env.DB.prepare('INSERT INTO posts VALUES (?)').bind('from workerd').run()",
    'const blocked = [',
    "  ['Durable Object', () => Counter.get().count()],",
    "  ['Durable Object', () => Shop.create({ name: 'Example' })],",
    "  ['JOBS (queue)', () => ExampleJob.later({})],",
    "  ['BUCKET (r2)', () => bucket().get('photo')],",
    "  ['CACHE (kv)', () => cached('a', '1 minute', () => 'value')],",
    "  ['SIGN_IN_LIMIT (rate-limit)', () => env.SIGN_IN_LIMIT.limit({ key: 'user' })],",
    '] as const',
    'for (const [label, action] of blocked) {',
    '  try { await action() } catch (error) {',
    "    if (String(error).includes('Deployed seeds can use only D1 and text bindings.') && String(error).includes(label)) continue",
    '    throw error',
    '  }',
    '  throw new Error(`Was allowed: ${label}`)',
    '}',
    "if (await env.DB.prepare('SELECT COUNT(*) FROM registered_objects').first('COUNT(*)') !== 0) throw new Error('Object registered')",
    "console.log('Seed wrote %s', await env.DB.prepare('SELECT title FROM posts').first('title'))",
    "throw new Error('Seed exploded')",
  ]

  app.write('db/seeds.ts', lines.join('\n'))
  const stdout = vi.spyOn(process.stdout, 'write')

  await expect(
    runSeeds(
      app.root,
      {
        account: account.id,
        environment: 'staging',
        databaseId: database.uuid,
      },
      (root, target) => startSeedServer(root, target, false),
    ),
  ).rejects.toThrow(`db/seeds.ts:${lines.length}: Seed exploded`)

  expect(stdout.mock.calls.map(([chunk]) => String(chunk)).join('')).toContain(
    'Seed wrote from workerd',
  )
})
