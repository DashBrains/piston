import { afterEach, beforeEach, expect, test } from 'vitest'
import {
  Application,
  apply,
  firstMigration,
  getVersion,
  nextMigration,
  publish,
  queryLedger,
  selectApplied,
  version,
  whoami,
  workersList,
} from './application.js'

let app: Application

beforeEach(() => {
  app = new Application()
})

afterEach(() => app.close())

test('reports the failed migration and keeps the earlier migration and old code', async () => {
  app.useDatabase()
  app.prepare({ live: version, migrationFailure: nextMigration })
  const result = await app.deploy()

  expect(result.status).toBe(1)

  expect(result.stderr).toBe(
    [
      `D1 migrations failed at db/migrate/${nextMigration}. no such table: missing_posts: SQLITE_ERROR`,
      'The old code is still live.',
    ].join('\n'),
  )

  expect(app.calls()).toEqual([
    whoami,
    workersList,
    getVersion,
    queryLedger,
    apply,
    queryLedger,
    selectApplied,
  ])

  expect(app.state()).toMatchObject({
    applied: [firstMigration],
    live: version,
  })
})

test('leaves the database of another project with the same Worker name alone', async () => {
  app.useDatabase()
  app.prepare({ live: version, applied: ['0001_other_project.sql'] })
  const result = await app.deploy()

  expect(result.status).toBe(1)

  expect(result.stderr).toBe(
    [
      'The database of the Worker blog has migrations that are not in db/migrate: 0001_other_project.sql. Nothing was migrated.',
      'Restore these files if they belong to this application. If another project uses the name blog, set another Worker name in cloudflare.config.ts.',
    ].join('\n'),
  )

  expect(app.state().applied).toEqual(['0001_other_project.sql'])
  expect(app.state().live).toEqual(version)
})

test('fails when cf publishes nothing after a declined question', async () => {
  app.useDatabase()
  app.prepare({ live: version, publishFailure: 'declined' })
  const result = await app.deploy()

  expect(result.status).toBe(1)

  expect(result.stderr).toBe(
    'Nothing was published. Applied migrations stay applied.',
  )
})

test.each([
  [
    'before',
    'The old code is still live. Applied migrations stay applied. If Cloudflare wanted a confirmation, run piston deploy once in a terminal.',
  ],
  ['after', 'The new code is live. Applied migrations stay applied.'],
] as const)(
  'reports which code is live after a publish failure %s activation',
  async (publishFailure, message) => {
    app.useDatabase()
    app.prepare({ live: version, publishFailure })
    const result = await app.deploy()

    expect(result.status).toBe(1)

    expect(result.stderr).toBe(
      ['Cloudflare could not finish the deploy.', message].join('\n'),
    )

    expect(app.calls()).toEqual([
      whoami,
      workersList,
      getVersion,
      queryLedger,
      apply,
      publish,
      workersList,
    ])

    expect(app.state().applied).toEqual([firstMigration, nextMigration])

    expect(app.state().live?.id === version.id).toBe(
      publishFailure === 'before',
    )
  },
)
