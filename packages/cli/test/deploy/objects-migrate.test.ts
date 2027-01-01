import { afterEach, beforeEach, expect, test } from 'vitest'
import { Application, database, version } from './application.js'

const worker = 'blog-staging'
const jobs = { queue_name: 'staging-work', queue_id: 'jobs-id' }
const failed = { queue_name: 'staging-failures', queue_id: 'failed-id' }
const versions = ['20270101000001', 'legacy.sql']

const bindings = [
  { name: 'DB', type: 'd1', database_id: database.uuid },
  { name: 'JOBS', type: 'queue', queue_name: jobs.queue_name },
  { name: 'FAILED_JOBS', type: 'queue', queue_name: failed.queue_name },
  {
    name: 'PISTON_OBJECT_MIGRATIONS',
    type: 'plain_text',
    text: JSON.stringify({ Store: versions, Counter: versions }),
  },
]

let app: Application

beforeEach(() => {
  app = new Application()

  app.write('package.json', {
    name: 'blog',
    type: 'module',
    dependencies: {
      '@pistonjs/core': '*',
      '@pistonjs/database': '*',
      '@pistonjs/jobs': '*',
      '@pistonjs/objects': '*',
    },
  })

  app.write(
    'app/objects/application_object.ts',
    'export class ApplicationObject extends DurableObject {}',
  )

  app.write(
    'app/objects/base_store.ts',
    'export abstract class BaseStore extends ApplicationObject { static readonly lookup = [] as const }',
  )

  app.write('app/objects/store.ts', 'export class Store extends BaseStore {}')
  app.write('app/objects/outlet.ts', 'export class Outlet extends BaseStore {}')

  app.write(
    'app/objects/counter.ts',
    'export class Counter extends ApplicationObject {}',
  )

  app.write('app/models/failed_job.ts', 'export class FailedJob {}')

  app.prepare({
    workers: {
      [worker]: {
        ...version,
        bindings,
        exports: {
          Store: { type: 'durable-object' },
          Outlet: { type: 'durable-object' },
          Counter: { type: 'durable-object' },
        },
      },
    },
    d1: [database],
    queues: [jobs, { ...failed, consumers: [{ script_name: worker }] }],
    registeredObjects: [],
  })
})

afterEach(() => app.close())

function migrate(className = 'Store'): ReturnType<Application['run']> {
  return app.run(['objects', 'migrate', className, 'staging'])
}

test('pages ready objects and sends live migration versions in batches of 40', async () => {
  const ready = Array.from({ length: 203 }, (_, index) => ({
    id: index + 3,
    uuid: `store-${index + 1}`,
    object_class: 'Store',
    state: 'ready',
  }))

  app.prepare({
    registeredObjects: [
      ...ready,
      { id: 1, uuid: 'pending', object_class: 'Store', state: 'pending' },
      { id: 2, uuid: 'deleting', object_class: 'Store', state: 'deleting' },
      { id: 206, uuid: 'outlet', object_class: 'Outlet', state: 'ready' },
    ],
  })

  app.write('db/objects/store/20270101000002_local_only.sql', 'SELECT 1;')

  const result = await migrate()

  expect(result).toEqual({
    status: 0,
    stdout:
      'Sent 203 Store migration jobs to staging-work.\nSee failures with piston jobs failed staging.',
    stderr: '',
  })

  const pages = app
    .calls()
    .filter(([command, action]) => command === 'd1' && action === 'query')

  expect(pages.map((args) => args.at(-1))).toEqual([
    '0',
    '42',
    '82',
    '122',
    '162',
    '202',
  ])

  const batches = app.state().sentBatches ?? []

  expect(batches.map(({ messages }) => messages.length)).toEqual([
    40, 40, 40, 40, 40, 3,
  ])

  expect(new Set(batches.map(({ queue }) => queue))).toEqual(
    new Set([jobs.queue_id]),
  )

  expect(batches.flatMap(({ messages }) => messages)).toEqual(
    ready.map(({ uuid }) => ({
      content_type: 'json',
      body: {
        job: '~piston:migrate-object',
        args: { versions },
        object: { class: 'Store', name: uuid },
      },
    })),
  )

  expect(app.calls().map(([command]) => command)).not.toContain('deploy')
})

test('tells the developer where failures wait without a failed job consumer', async () => {
  app.remove('app/models/failed_job.ts')

  app.prepare({
    queues: [jobs, { ...failed, consumers: [] }],
    registeredObjects: [
      { id: 1, uuid: 'store', object_class: 'Store', state: 'ready' },
    ],
  })

  expect(await migrate()).toEqual({
    status: 0,
    stdout:
      'Sent 1 Store migration job to staging-work.\nFailures wait in the staging-failures queue. The deployed Worker has no FailedJob consumer.',
    stderr: '',
  })
})

test.each([
  [
    'Unknown',
    1,
    'The deployed Worker blog-staging has no Durable Object class named Unknown.',
  ],
  [
    'Outlet',
    0,
    'Outlet has no migrations in the deployed Worker blog-staging.',
  ],
] as const)(
  'checks %s before reading the registry',
  async (name, status, message) => {
    expect(await migrate(name)).toEqual({
      status,
      stdout: status === 0 ? message : '',
      stderr: status === 1 ? message : '',
    })

    expect(app.calls().map(([command]) => command)).not.toContain('d1')
    expect(app.state().sentBatches).toBeUndefined()
  },
)

test.each([
  ['the registry holds none of them', [], 0],
  ['the database has no registry', undefined, 1],
])('says which objects it can list when %s', async (_case, objects, status) => {
  app.prepare({ registeredObjects: objects })

  const result = await migrate('Counter')

  expect(result.status).toBe(status)

  expect(result.stdout + result.stderr).toBe(
    'No Counter objects are registered. Piston can list only the objects of a class with static lookup. Other objects migrate when they next wake.',
  )

  expect(app.state().sentBatches).toBeUndefined()
})

test('names the missing Worker and the command that deploys it', async () => {
  app.prepare({ workers: {} })

  expect(await migrate()).toEqual({
    status: 1,
    stdout: '',
    stderr:
      'The Worker blog-staging is not deployed. Run piston deploy staging first.',
  })

  expect(app.state().sentBatches).toBeUndefined()
})
