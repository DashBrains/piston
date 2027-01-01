import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { openDatabase } from '../src/database/open-database.js'
import { databaseWorkerConfig } from '../src/database/worker-config.js'
import { formatFailedJobs } from '../src/jobs/index.js'
import { copyModelsFixture, runPiston } from './support/models-fixture.js'

let root = ''

beforeEach(() => {
  root = copyModelsFixture()

  const manifest = JSON.parse(
    readFileSync(path.join(root, 'package.json'), 'utf8'),
  ) as { dependencies: Record<string, string> }

  manifest.dependencies['@pistonjs/jobs'] = 'workspace:*'
  write('package.json', `${JSON.stringify(manifest, null, 2)}\n`)
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function write(file: string, contents: string): void {
  const fullPath = path.join(root, file)
  mkdirSync(path.dirname(fullPath), { recursive: true })
  writeFileSync(fullPath, contents)
}

function run(...args: string[]) {
  return runPiston(root, args)
}

async function queryAll<Row>(sql: string): Promise<Row[]> {
  const { worker, binding } = await databaseWorkerConfig(root)

  const { database, close } = await openDatabase({
    worker,
    id: binding.id,
    folder: path.join(root, '.cloudflare/state/v3'),
  })

  try {
    const { results } = await database.prepare(sql).all<Row>()

    return results
  } finally {
    await close()
  }
}

async function insertFailedJob(record: {
  readonly messageId: string
  readonly job: string
  readonly args: unknown
  readonly errorName: string
  readonly errorMessage: string
  readonly errorStack: string | null
  readonly attempts: number
  readonly failedAt: Date
}): Promise<number> {
  const { worker, binding } = await databaseWorkerConfig(root)

  const { database, close } = await openDatabase({
    worker,
    id: binding.id,
    folder: path.join(root, '.cloudflare/state/v3'),
  })

  try {
    const now = Date.now()

    const row = await database
      .prepare(
        'INSERT INTO failed_jobs (message_id, job, args, error_name, error_message, error_stack, attempts, failed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id',
      )
      .bind(
        record.messageId,
        record.job,
        JSON.stringify(record.args),
        record.errorName,
        record.errorMessage,
        record.errorStack,
        record.attempts,
        record.failedAt.getTime(),
        now,
        now,
      )
      .first<{ id: number }>()

    if (row === null) throw new Error('Failed to insert failed job.')

    return row.id
  } finally {
    await close()
  }
}

async function setupJobsApp(): Promise<void> {
  write(
    'cloudflare.config.ts',
    `
    export default { worker: {
      name: 'shop',
      compatibilityDate: '2026-12-16',
      compatibilityFlags: ['nodejs_compat'],
      env: {
        DB: { type: 'd1', name: 'shop-data', id: 'e8cc4fc1-d92e-4f33-bce9-a94520b26228' },
        JOBS: { type: 'queue', name: 'shop-work' },
        FAILED_JOBS: { type: 'queue', name: 'shop-failures' },
      },
    } }
  `,
  )

  write(
    'app/jobs/application_job.ts',
    'export class ApplicationJob extends Job {}\n',
  )

  write(
    'app/jobs/create_post_job.ts',
    [
      "import * as z from 'zod'",
      '',
      'export class CreatePostJob extends ApplicationJob.args({',
      '  title: z.string(),',
      '  followUp: z.string().optional(),',
      '  fail: z.boolean().optional(),',
      '}) {',
      '  async perform(): Promise<void> {',
      "    if (this.args.fail) throw new Error('Post job exploded')",
      "    if (this.args.title === 'odd') throw Object.create(null)",
      '',
      '    await Post.create({ title: this.args.title })',
      '',
      '    if (this.args.followUp !== undefined) {',
      '      await CreatePostJob.later({ title: this.args.followUp })',
      '    }',
      '  }',
      '}',
      '',
    ].join('\n'),
  )

  expect((await run('generate', 'failed-jobs')).status).toBe(0)
  expect((await run('db', 'migrate')).status).toBe(0)
}

test('leaves out what the table no longer has', () => {
  expect(formatFailedJobs([{ id: 1, job: 'CleanJob' }], { json: false })).toBe(
    '1  CleanJob\n',
  )
})

test('jobs failed reports missing FailedJob, empty state, one-line rows without args and full --json', async () => {
  const missing = await run('jobs', 'failed')
  expect(missing.status).toBe(1)
  expect(missing.stderr).toContain('piston generate failed-jobs')

  await setupJobsApp()

  expect(await run('jobs', 'failed')).toEqual({
    status: 0,
    stdout: 'No failed jobs.',
    stderr: '',
  })

  expect(await run('jobs', 'failed', '--json')).toEqual({
    status: 0,
    stdout: '[]',
    stderr: '',
  })

  const firstId = await insertFailedJob({
    messageId: 'msg-1',
    job: 'CreatePostJob',
    args: { title: 'secret-token-value' },
    errorName: 'Error',
    errorMessage: `Line one\nLine \u001b[31mtwo\r${'x'.repeat(500)}`,
    errorStack: 'Error: Line one\n  at app/jobs/create_post_job.ts:9',
    attempts: 6,
    failedAt: new Date('2026-01-02T03:04:05.000Z'),
  })

  const secondId = await insertFailedJob({
    messageId: 'msg-2',
    job: 'CleanupJob',
    args: { token: 'another-secret' },
    errorName: 'TypeError',
    errorMessage: '',
    errorStack: null,
    attempts: 1,
    failedAt: new Date('2026-01-02T04:05:06.000Z'),
  })

  const listed = await run('jobs', 'failed')
  expect(listed.status, listed.stderr).toBe(0)

  const lines = listed.stdout.split('\n')
  expect(lines).toHaveLength(2)
  expect(lines[0]).toContain(String(firstId))
  expect(lines[0]).toContain('CreatePostJob')
  expect(lines[0]).toContain('6 attempts')
  expect(lines[0]).toContain('2026-01-02T03:04:05Z')
  expect(lines[0]).toContain('Error: Line one Line  [31mtwo xxx')
  expect(lines[0]?.length).toBeLessThan(300)
  expect(lines[1]).toContain(String(secondId))
  expect(lines[1]).toContain('CleanupJob')
  expect(lines[1]).toContain('1 attempt')
  expect(lines[1]).toContain('2026-01-02T04:05:06Z')
  expect(lines[1]).toContain('TypeError')
  expect(listed.stdout).not.toContain('secret-token-value')
  expect(listed.stdout).not.toContain('another-secret')

  const json = await run('jobs', 'failed', '--json')
  expect(json.status, json.stderr).toBe(0)

  expect(JSON.parse(json.stdout)).toMatchObject([
    {
      id: firstId,
      messageId: 'msg-1',
      job: 'CreatePostJob',
      args: { title: 'secret-token-value' },
      errorName: 'Error',
      errorMessage: expect.stringMatching(/^Line one\nLine .*x{500}$/s),
      errorStack: 'Error: Line one\n  at app/jobs/create_post_job.ts:9',
      attempts: 6,
      failedAt: '2026-01-02T03:04:05.000Z',
    },
    {
      id: secondId,
      messageId: 'msg-2',
      job: 'CleanupJob',
      args: { token: 'another-secret' },
      errorName: 'TypeError',
      errorMessage: '',
      errorStack: null,
      attempts: 1,
      failedAt: '2026-01-02T04:05:06.000Z',
      createdAt: expect.stringMatching(/Z$/),
    },
  ])

  // The application owns the table and can change its columns.
  write(
    'db/migrate/29991231000000_change_failed_jobs.sql',
    [
      'ALTER TABLE failed_jobs DROP COLUMN error_stack;',
      '--> statement-breakpoint',
      "ALTER TABLE failed_jobs ADD COLUMN region text DEFAULT 'eu';",
    ].join('\n'),
  )

  const migrated = await run('db', 'migrate')
  expect(migrated.status, migrated.stderr).toBe(0)
  expect(await run('jobs', 'failed')).toEqual(listed)
  const changed = await run('jobs', 'failed', '--json')
  const [first] = JSON.parse(changed.stdout) as Record<string, unknown>[]
  expect(first).toMatchObject({ messageId: 'msg-1', region: 'eu' })
  expect(first).not.toHaveProperty('errorStack')
})

test('jobs retry runs selected and --all failed jobs with follow-ups and keeps failing records', async () => {
  const manifest = JSON.parse(
    readFileSync(path.join(root, 'package.json'), 'utf8'),
  ) as { dependencies: Record<string, string> }

  manifest.dependencies['@pistonjs/storage'] = 'workspace:*'
  write('package.json', JSON.stringify(manifest))

  write(
    'config/routes.ts',
    "export default routes((r) => r.use(publicFiles('/retry-media')))\n",
  )

  write(
    'app/models/post.ts',
    `export class Post extends ApplicationModel.fields({
  title: string().required(),
  attachment: file().public(),
}) {}
`,
  )

  write(
    'app/jobs/record_post_url_job.ts',
    `export class RecordPostUrlJob extends ApplicationJob.args({}) {
  async perform(): Promise<void> {
    const post = await Post.create({
      title: 'From retry all',
      attachment: new File(['from retry'], 'attachment.txt', { type: 'text/plain' }),
    })
    if (post.attachment === null) throw new Error('The post has no attachment.')
    await post.update({ title: post.attachment.url() })
  }
}
`,
  )

  await setupJobsApp()

  expect((await run('jobs', 'retry')).status).toBe(2)
  expect((await run('jobs', 'retry', '--all', '1')).status).toBe(2)
  expect((await run('jobs', 'retry', 'abc')).status).toBe(2)

  expect(await run('jobs', 'retry', '--all')).toEqual({
    status: 0,
    stdout: 'No failed jobs.',
    stderr: '',
  })

  const goodId = await insertFailedJob({
    messageId: 'msg-good',
    job: 'CreatePostJob',
    args: { title: 'Retried post', followUp: 'Child post' },
    errorName: 'Error',
    errorMessage: 'temporary error',
    errorStack: null,
    attempts: 2,
    failedAt: new Date('2026-01-02T03:04:05.000Z'),
  })

  const badId = await insertFailedJob({
    messageId: 'msg-bad',
    job: 'CreatePostJob',
    args: { title: 'never-logged-arg', fail: true },
    errorName: 'Error',
    errorMessage: 'still broken',
    errorStack: null,
    attempts: 2,
    failedAt: new Date('2026-01-02T03:05:05.000Z'),
  })

  const missing = await run('jobs', 'retry', '999')
  expect(missing.status).toBe(1)
  expect(missing.stderr).toContain('Failed job 999 was not found.')

  const partial = await run('jobs', 'retry', String(goodId), String(badId))
  expect(partial.status).toBe(1)
  expect(partial.stdout).toContain(`Retried #${goodId} (CreatePostJob).`)
  expect(partial.stderr).toContain(`Failed #${badId} (CreatePostJob):`)
  expect(partial.stderr).toContain('app/jobs/create_post_job.ts:9')
  expect(partial.stderr).toContain('Post job exploded')
  expect(partial.stderr).not.toContain('never-logged-arg')

  expect(
    await queryAll<{ title: string }>('SELECT title FROM posts ORDER BY id'),
  ).toEqual([{ title: 'Retried post' }, { title: 'Child post' }])

  expect(
    await queryAll<{ id: number }>('SELECT id FROM failed_jobs ORDER BY id'),
  ).toEqual([{ id: badId }])

  const oddId = await insertFailedJob({
    messageId: 'msg-odd',
    job: 'CreatePostJob',
    args: { title: 'odd' },
    errorName: 'Error',
    errorMessage: 'temporary',
    errorStack: null,
    attempts: 1,
    failedAt: new Date('2026-01-02T03:06:05.000Z'),
  })

  const secondGoodId = await insertFailedJob({
    messageId: 'msg-good-2',
    job: 'RecordPostUrlJob',
    args: {},
    errorName: 'Error',
    errorMessage: 'temporary',
    errorStack: null,
    attempts: 1,
    failedAt: new Date('2026-01-02T03:06:05.000Z'),
  })

  const allWithFailure = await run('jobs', 'retry', '--all')
  expect(allWithFailure.status).toBe(1)

  expect(allWithFailure.stdout).toContain(
    `Retried #${secondGoodId} (RecordPostUrlJob).`,
  )

  expect(allWithFailure.stderr).toContain(`Failed #${badId} (CreatePostJob):`)

  expect(allWithFailure.stderr).toContain(
    `Failed #${oddId} (CreatePostJob): Something that is not an Error was thrown.`,
  )

  expect(
    await queryAll<{ id: number }>('SELECT id FROM failed_jobs ORDER BY id'),
  ).toEqual([{ id: badId }, { id: oddId }])

  expect(
    await queryAll<{ title: string }>('SELECT title FROM posts ORDER BY id'),
  ).toEqual([
    { title: 'Retried post' },
    { title: 'Child post' },
    {
      title: expect.stringMatching(
        /^\/retry-media\/posts\/attachment\/[0-9a-f-]{36}$/,
      ),
    },
  ])
}, 120_000)
