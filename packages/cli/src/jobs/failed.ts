import path from 'node:path'
import { findAppClasses } from '../autoload/app-classes.js'
import { openDatabase } from '../database/open-database.js'
import { databaseWorkerConfig } from '../database/worker-config.js'
import {
  type FailedJobRecord,
  type FormatFailedJobsOptions,
  formatFailedJobs,
} from './format.js'

interface StoredFailedJobRow {
  readonly id: number
  readonly message_id: string
  readonly job: string
  readonly args: string
  readonly error_name: string
  readonly error_message: string
  readonly error_stack: string | null
  readonly attempts: number
  readonly failed_at: number | string
}

/** Lists records from the local `failed_jobs` table. */
export async function listFailedJobs(
  root: string,
  options: FormatFailedJobsOptions,
): Promise<void> {
  if (!findAppClasses(root).has('FailedJob')) {
    throw new Error(
      'FailedJob is not defined. Run piston generate failed-jobs and piston db migrate first.',
    )
  }

  const { worker, binding } = await databaseWorkerConfig(root)

  const { database, close } = await openDatabase({
    worker,
    id: binding.id,
    folder: path.join(root, '.cloudflare/state/v3'),
  })

  try {
    const rows = await readRows(database)
    const records = rows.map(toRecord)
    process.stdout.write(formatFailedJobs(records, options))
  } finally {
    await close()
  }
}

async function readRows(
  database: Awaited<ReturnType<typeof openDatabase>>['database'],
): Promise<StoredFailedJobRow[]> {
  try {
    const { results } = await database
      .prepare(
        'SELECT id, message_id, job, args, error_name, error_message, error_stack, attempts, failed_at FROM failed_jobs ORDER BY id ASC',
      )
      .all<StoredFailedJobRow>()

    return results
  } catch (cause) {
    if (
      cause instanceof Error &&
      /no such table:\s*failed_jobs/i.test(cause.message)
    ) {
      throw new Error(
        'The failed_jobs table does not exist. Run piston db migrate first.',
        { cause },
      )
    }

    throw cause
  }
}

function toRecord(row: StoredFailedJobRow): FailedJobRecord {
  return {
    id: row.id,
    messageId: row.message_id,
    job: row.job,
    args: parseStoredArgs(row.args),
    errorName: row.error_name,
    errorMessage: row.error_message,
    errorStack: row.error_stack,
    attempts: row.attempts,
    failedAt: formatTimestamp(row.failed_at),
  }
}

function parseStoredArgs(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

function formatTimestamp(value: number | string): string {
  const date = new Date(value)

  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString()
}
