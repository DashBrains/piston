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

test.each([
  ['before', 'The old code is still live.'],
  ['after', 'The new code is live.'],
] as const)(
  'reports which code is live after a publish failure %s activation',
  async (publishFailure, message) => {
    app.useDatabase()
    app.prepare({ live: version, publishFailure })
    const result = await app.deploy()

    expect(result.status).toBe(1)

    expect(result.stderr).toBe(
      [
        'Cloudflare could not finish the deploy.',
        `${message} Applied migrations stay applied.`,
      ].join('\n'),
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
