import { existsSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import {
  Application,
  account,
  database,
  firstMigration,
  nextMigration,
  otherAccount,
  version,
} from './application.js'

const jobsQueue = { queue_name: 'blog-jobs', queue_id: 'queue-prod-1' }

const stagingDatabase = {
  name: 'blog-staging-db',
  uuid: 'bbbbbbbb-0000-4000-8000-000000000002',
}

const stagingQueue = {
  queue_name: 'blog-staging-jobs',
  queue_id: 'queue-staging-1',
}

let app: Application

beforeEach(() => {
  app = new Application()
})

afterEach(() => app.close())

function useJobs(): void {
  app.write('package.json', {
    name: 'blog',
    type: 'module',
    dependencies: {
      '@pistonjs/core': '*',
      '@pistonjs/database': '*',
      '@pistonjs/jobs': '*',
    },
  })
}

function liveWith(dbId: string, queueName?: string) {
  return {
    ...version,
    bindings: [
      { name: 'DB', type: 'd1', database_id: dbId },
      ...(queueName === undefined
        ? []
        : [{ name: 'JOBS', type: 'queue', queue_name: queueName }]),
    ],
  }
}

function failedJobRow(
  id: number,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    message_id: `msg-${id}`,
    job: 'AddNoteJob',
    args: JSON.stringify({ note: `secret-${id}` }),
    object: null,
    error_name: 'Error',
    error_message: `boom ${id}`,
    error_stack: `Error: boom ${id}\n  at app/jobs/add_note_job.ts:4`,
    attempts: 3,
    failed_at: Date.parse('2026-01-02T03:04:05.000Z') + id * 1000,
    created_at: Date.parse('2026-01-02T03:04:05.000Z') + id * 1000,
    updated_at: Date.parse('2026-01-02T03:04:05.000Z') + id * 1000,
    ...overrides,
  }
}

test('db migrate applies pending migrations without building or publishing, and reports nothing pending', async () => {
  app.useDatabase()
  app.prepare({ live: liveWith(database.uuid), applied: [firstMigration] })

  const applied = await app.run(['db', 'migrate', 'production'])

  expect(applied).toEqual({
    status: 0,
    stdout: `Applying the database migrations:\n  ${nextMigration}`,
    stderr: '',
  })

  expect(app.state().applied).toEqual([firstMigration, nextMigration])
  expect(app.state().published).toBeUndefined()
  expect(existsSync(path.join(app.root, '.cloudflare/output'))).toBe(false)

  const none = await app.run(['db', 'migrate', 'production'])

  expect(none).toEqual({
    status: 0,
    stdout: 'No pending migrations.',
    stderr: '',
  })
})

test('db migrate stops on destructive changes, continues with --allow-destructive, and requires an environment for the flag', async () => {
  app.useDatabase()
  const addDraft = '0002_add_draft.sql'
  const dropDraft = '0001_drop_draft.sql'

  app.write(
    `db/migrate/${addDraft}`,
    'ALTER TABLE posts ADD COLUMN draft TEXT;',
  )

  app.write(`db/migrate/${dropDraft}`, 'ALTER TABLE posts DROP COLUMN draft;')

  app.prepare({
    live: liveWith(database.uuid),
    applied: [firstMigration, addDraft],
  })

  const missingEnv = await app.run(['db', 'migrate', '--allow-destructive'])
  expect(missingEnv.status).toBe(2)

  expect(missingEnv.stderr).toContain(
    '--allow-destructive needs an environment.',
  )

  expect(app.calls()).toEqual([])

  const stopped = await app.run(['db', 'migrate', 'production'])
  expect(stopped.status).toBe(1)

  expect(stopped.stderr).toContain(
    'Stopped because these changes can lose data or break the live code.',
  )

  expect(stopped.stderr).toContain(
    `  db/migrate/${dropDraft} removes column "draft" from table "posts".`,
  )

  expect(stopped.stderr).toContain('Pass --allow-destructive to continue.')
  expect(app.state().applied).toEqual([firstMigration, addDraft])

  const allowed = await app.run([
    'db',
    'migrate',
    'production',
    '--allow-destructive',
  ])

  expect(allowed.status, allowed.stderr).toBe(0)

  expect(allowed.stdout).toContain(
    'Continuing because --allow-destructive is set.',
  )

  expect(allowed.stdout).toContain(`Applying the database migrations:`)

  expect(app.state().applied).toEqual([
    firstMigration,
    addDraft,
    dropDraft,
    nextMigration,
  ])
})

test('db migrate targets staging without touching production and errors when not deployed', async () => {
  app.useDatabase()

  const undeployedProd = await app.run(['db', 'migrate', 'production'])

  expect(undeployedProd).toEqual({
    status: 1,
    stdout: '',
    stderr: 'The Worker blog is not deployed. Run piston deploy first.',
  })

  const undeployedStaging = await app.run(['db', 'migrate', 'staging'])

  expect(undeployedStaging).toEqual({
    status: 1,
    stdout: '',
    stderr:
      'The Worker blog-staging is not deployed. Run piston deploy staging first.',
  })

  app.prepare({
    d1: [database, stagingDatabase],
    workers: {
      blog: liveWith(database.uuid),
      'blog-staging': liveWith(stagingDatabase.uuid),
    },
    appliedByDatabase: {
      [database.uuid]: [firstMigration],
      [stagingDatabase.uuid]: [],
    },
  })

  const result = await app.run(['db', 'migrate', 'staging'])

  expect(result).toEqual({
    status: 0,
    stdout: `Applying the database migrations:\n  ${firstMigration}\n  ${nextMigration}`,
    stderr: '',
  })

  expect(app.state().appliedByDatabase).toEqual({
    [database.uuid]: [firstMigration],
    [stagingDatabase.uuid]: [firstMigration, nextMigration],
  })
})

test('uses neutral account-selection messages and reads accountId from cloudflare.config.ts', async () => {
  app.useDatabase()

  app.prepare({
    accounts: [account, otherAccount],
    live: liveWith(database.uuid),
  })

  const cancelled = await app.run(['db', 'migrate', 'production'], {
    answers: { 'Type a number from 1 to 2: ': '9' },
  })

  expect(cancelled.status).toBe(1)
  expect(cancelled.stderr).toBe('Cancelled. Choose one of the listed accounts.')
  expect(cancelled.stderr).not.toContain('Deployment')

  app.write(
    'cloudflare.config.ts',
    `export default { accountId: ${JSON.stringify(otherAccount.id)}, worker: { name: 'blog', compatibilityDate: '2026-12-16' } }\n`,
  )

  app.prepare({
    calls: [],
    live: liveWith(database.uuid),
    applied: [firstMigration, nextMigration],
  })

  const configured = await app.run(['db', 'migrate', 'production'])

  expect(configured).toEqual({
    status: 0,
    stdout: 'No pending migrations.',
    stderr: '',
  })

  expect(
    app.state().calls.every((call) => call.account === otherAccount.id),
  ).toBe(true)
})

test('jobs failed lists text and JSON across multiple pages, targets staging, and errors when not deployed', async () => {
  useJobs()

  const undeployed = await app.run(['jobs', 'failed', 'staging'])

  expect(undeployed).toEqual({
    status: 1,
    stdout: '',
    stderr:
      'The Worker blog-staging is not deployed. Run piston deploy staging first.',
  })

  const rows = Array.from({ length: 25 }, (_, index) =>
    failedJobRow(index + 1, {
      job: index === 24 ? 'VeryLongJobName' : 'AddNoteJob',
      attempts: index === 0 ? 1 : 3,
      ...(index === 2
        ? { object: JSON.stringify({ class: 'Room', name: 'lobby' }) }
        : {}),
    }),
  )

  app.prepare({
    d1: [database, stagingDatabase],
    workers: {
      blog: liveWith(database.uuid, jobsQueue.queue_name),
      'blog-staging': liveWith(stagingDatabase.uuid, stagingQueue.queue_name),
    },
    failedJobsByDatabase: {
      [database.uuid]: rows,
      [stagingDatabase.uuid]: [
        failedJobRow(7, {
          job: 'StagingOnlyJob',
          error_message: 'staging fail',
        }),
      ],
    },
  })

  const textResult = await app.run(['jobs', 'failed', 'production'])
  expect(textResult.status, textResult.stderr).toBe(0)

  const lines = textResult.stdout.split('\n')
  expect(lines).toHaveLength(25)
  expect(lines[0]).toContain(' 1  AddNoteJob')
  expect(lines[0]).toContain('1 attempt ')
  expect(lines[24]).toContain('25  VeryLongJobName')
  expect(textResult.stdout).not.toContain('secret-1')

  const pages = app
    .calls()
    .filter((args) => args.at(-1)?.startsWith('SELECT * FROM failed_jobs'))

  expect(pages).toHaveLength(2)

  const jsonResult = await app.run(['jobs', 'failed', 'production', '--json'])
  expect(jsonResult.status, jsonResult.stderr).toBe(0)

  const parsed = JSON.parse(jsonResult.stdout) as Record<string, unknown>[]
  expect(parsed).toHaveLength(25)

  expect(parsed[2]).toMatchObject({
    id: 3,
    messageId: 'msg-3',
    job: 'AddNoteJob',
    args: { note: 'secret-3' },
    object: { class: 'Room', name: 'lobby' },
  })

  const stagingResult = await app.run(['jobs', 'failed', 'staging'])
  expect(stagingResult.status, stagingResult.stderr).toBe(0)
  expect(stagingResult.stdout).toContain('7  StagingOnlyJob')
  expect(stagingResult.stdout).not.toContain('AddNoteJob')
})

test('jobs retry sends one, several, all across pages, and jobs with an object, and stops on unknown ids', async () => {
  useJobs()

  const undeployed = await app.run(['jobs', 'retry', 'production', '1'])

  expect(undeployed).toEqual({
    status: 1,
    stdout: '',
    stderr: 'The Worker blog is not deployed. Run piston deploy first.',
  })

  app.prepare({
    d1: [database, stagingDatabase],
    queues: [jobsQueue, stagingQueue],
    workers: {
      blog: liveWith(database.uuid, jobsQueue.queue_name),
      'blog-staging': liveWith(stagingDatabase.uuid, stagingQueue.queue_name),
    },
    failedJobsByDatabase: {
      [database.uuid]: [
        failedJobRow(12, {
          job: 'AddNoteJob',
          args: JSON.stringify({ postId: 12, token: 'private-secret' }),
        }),
        failedJobRow(15, {
          job: 'NotifyRoomJob',
          args: JSON.stringify({ text: 'hello' }),
          object: JSON.stringify({ class: 'Room', name: 'lobby' }),
        }),
        failedJobRow(18, {
          job: 'CleanupJob',
          args: JSON.stringify({ days: 7 }),
          object: 'null',
        }),
      ],
      [stagingDatabase.uuid]: [
        failedJobRow(4, {
          job: 'StagingJob',
          args: JSON.stringify({ ok: true }),
        }),
      ],
    },
  })

  // Unknown id stops before sending anything.
  const unknown = await app.run(['jobs', 'retry', 'production', '12', '999'])

  expect(unknown).toEqual({
    status: 1,
    stdout: '',
    stderr: 'Failed job 999 was not found.',
  })

  expect(app.state().sentBatches).toBeUndefined()
  expect(app.state().failedJobsByDatabase?.[database.uuid]).toHaveLength(3)

  // Retry one job, verifying private args stay off argv and delete follows push.
  app.prepare({ calls: [] })
  const one = await app.run(['jobs', 'retry', 'production', '12'])

  expect(one).toEqual({
    status: 0,
    stdout: 'Sent #12 (AddNoteJob) to blog-jobs.',
    stderr: '',
  })

  expect(app.state().sentBatches).toEqual([
    {
      queue: jobsQueue.queue_id,
      messages: [
        {
          content_type: 'json',
          body: {
            job: 'AddNoteJob',
            args: { postId: 12, token: 'private-secret' },
          },
        },
      ],
    },
  ])

  const calls = app.calls()
  expect(JSON.stringify(calls)).not.toContain('private-secret')

  const pushIndex = calls.findIndex(
    ([first, second, third]) =>
      first === 'queues' && second === 'messages' && third === 'bulk-push',
  )

  const deleteIndex = calls.findIndex(
    (entry) =>
      entry[0] === 'd1' &&
      entry[1] === 'query' &&
      entry.includes('DELETE FROM failed_jobs WHERE id = 12'),
  )

  expect(pushIndex).toBeGreaterThan(-1)
  expect(deleteIndex).toBeGreaterThan(pushIndex)

  // Retry several, including a job with an object.
  const several = await app.run(['jobs', 'retry', 'production', '15', '18'])

  expect(several).toEqual({
    status: 0,
    stdout: [
      'Sent #15 (NotifyRoomJob) to blog-jobs.',
      'Sent #18 (CleanupJob) to blog-jobs.',
    ].join('\n'),
    stderr: '',
  })

  expect(app.state().sentBatches?.slice(1)).toEqual([
    {
      queue: jobsQueue.queue_id,
      messages: [
        {
          content_type: 'json',
          body: {
            job: 'NotifyRoomJob',
            args: { text: 'hello' },
            object: { class: 'Room', name: 'lobby' },
          },
        },
      ],
    },
    {
      queue: jobsQueue.queue_id,
      messages: [
        {
          content_type: 'json',
          body: {
            job: 'CleanupJob',
            args: { days: 7 },
          },
        },
      ],
    },
  ])

  expect(app.state().failedJobsByDatabase?.[database.uuid]).toEqual([])

  // Retry --all when empty.
  expect(await app.run(['jobs', 'retry', 'production', '--all'])).toEqual({
    status: 0,
    stdout: 'No failed jobs.',
    stderr: '',
  })

  // Retry --all across multiple pages on staging.
  const stagingRows = Array.from({ length: 22 }, (_, index) =>
    failedJobRow(index + 1, { job: `StagingJob${index + 1}` }),
  )

  app.prepare({
    sentBatches: [],
    failedJobsByDatabase: {
      [database.uuid]: [],
      [stagingDatabase.uuid]: stagingRows,
    },
  })

  const allStaging = await app.run(['jobs', 'retry', 'staging', '--all'])
  expect(allStaging.status, allStaging.stderr).toBe(0)
  expect(allStaging.stdout.split('\n')).toHaveLength(22)

  expect(allStaging.stdout).toContain(
    'Sent #1 (StagingJob1) to blog-staging-jobs.',
  )

  expect(allStaging.stdout).toContain(
    'Sent #22 (StagingJob22) to blog-staging-jobs.',
  )

  expect(app.state().sentBatches).toHaveLength(22)
  expect(app.state().sentBatches?.[0]?.queue).toBe(stagingQueue.queue_id)
  expect(app.state().failedJobsByDatabase?.[stagingDatabase.uuid]).toEqual([])
})

test('jobs retry keeps the record on failed send and reports a failed delete after send', async () => {
  useJobs()

  app.prepare({
    d1: [database],
    queues: [jobsQueue],
    live: liveWith(database.uuid, jobsQueue.queue_name),
    failedJobs: [
      failedJobRow(1, { job: 'BrokenSendJob' }),
      failedJobRow(2, { job: 'HealthyJob' }),
    ],
    pushFailure: 'BrokenSendJob',
  })

  const failedSend = await app.run(['jobs', 'retry', 'production', '1', '2'])
  expect(failedSend.status).toBe(1)
  expect(failedSend.stdout).toBe('Sent #2 (HealthyJob) to blog-jobs.')

  expect(failedSend.stderr).toBe(
    'Failed #1 (BrokenSendJob): cf queues messages bulk-push failed. Queue push failed.',
  )

  expect(app.state().failedJobs?.map((row) => row.id)).toEqual([1])
  expect(app.state().sentBatches).toHaveLength(1)

  app.prepare({
    pushFailure: undefined,
    deleteFailure: 1,
    sentBatches: [],
  })

  const failedDelete = await app.run(['jobs', 'retry', 'production', '1'])
  expect(failedDelete.status).toBe(1)
  expect(failedDelete.stdout).toBe('')

  expect(failedDelete.stderr).toBe(
    'Sent #1 (BrokenSendJob) to blog-jobs, but its record is still in failed_jobs. Another retry sends it again. cf d1 query failed. D1 delete failed.',
  )

  expect(app.state().sentBatches).toHaveLength(1)
  expect(app.state().failedJobs?.map((row) => row.id)).toEqual([1])
})

test('jobs failed names the missing table and the command that adds it', async () => {
  useJobs()

  app.prepare({
    d1: [database],
    live: liveWith(database.uuid),
    missingFailedJobsTable: true,
  })

  expect(await app.run(['jobs', 'failed', 'production'])).toEqual({
    status: 1,
    stdout: '',
    stderr:
      'The failed_jobs table does not exist. Run piston generate failed-jobs if the application has no FailedJob model, then piston db migrate production.',
  })
})

test('jobs retry --all sends each record once when the jobs fail again at once', async () => {
  useJobs()

  app.prepare({
    d1: [database],
    queues: [jobsQueue],
    live: liveWith(database.uuid, jobsQueue.queue_name),
    failedJobs: Array.from({ length: 20 }, (_, index) =>
      failedJobRow(index + 1),
    ),
    jobsFailAgain: true,
  })

  const result = await app.run(['jobs', 'retry', 'production', '--all'])

  expect(result.status, result.stderr).toBe(0)
  expect(app.state().sentBatches).toHaveLength(20)
  expect(app.state().failedJobs).toHaveLength(20)
})

test('refuses a staging name that production has', async () => {
  app.useDatabase()

  app.write(
    'cloudflare.config.ts',
    "export default { worker: { name: 'blog-staging', compatibilityDate: '2026-12-16' } }\n",
  )

  app.prepare({
    d1: [database],
    workers: { 'blog-staging': liveWith(database.uuid) },
    applied: [firstMigration],
  })

  expect(await app.run(['db', 'migrate', 'staging'])).toEqual({
    status: 1,
    stdout: '',
    stderr:
      'Production is also named blog-staging in cloudflare.config.ts. Name the Worker without -staging. Piston adds it.',
  })

  expect(app.state().applied).toEqual([firstMigration])
})

test('reads the account of an environment from the folder that Vite uses', async () => {
  app.useDatabase()
  app.write('vite.config.mjs', "export default { envDir: 'environments' }\n")

  app.write(
    'environments/.env.staging',
    `CLOUDFLARE_ACCOUNT_ID=${otherAccount.id}\n`,
  )

  app.prepare({
    accounts: [account, otherAccount],
    d1: [database],
    workers: { 'blog-staging': liveWith(database.uuid) },
    applied: [firstMigration, nextMigration],
  })

  const result = await app.run(['db', 'migrate', 'staging'])

  expect(result.status, result.stderr).toBe(0)

  expect(
    app.state().calls.every((call) => call.account === otherAccount.id),
  ).toBe(true)
})
