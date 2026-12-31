import path from 'node:path'
import { findAppClasses } from '../autoload/app-classes.js'
import { openDatabase } from '../database/open-database.js'
import { databaseWorkerConfig } from '../database/worker-config.js'
import {
  type FailedJobRecord,
  type FormatFailedJobsOptions,
  formatFailedJobs,
} from './format.js'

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

type Row = Readonly<Record<string, unknown>>

async function readRows(
  database: Awaited<ReturnType<typeof openDatabase>>['database'],
): Promise<readonly Row[]> {
  try {
    const { results } = await database
      .prepare('SELECT * FROM failed_jobs ORDER BY id')
      .all<Row>()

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

/** The table belongs to the application, so it can have other columns. */
function toRecord(row: Row): FailedJobRecord {
  return Object.fromEntries(
    Object.entries(row).map(([column, value]) => [
      column.replace(/_([a-z0-9])/g, (_match, letter: string) =>
        letter.toUpperCase(),
      ),
      readValue(column, value),
    ]),
  )
}

function readValue(column: string, value: unknown): unknown {
  if ((column === 'args' || column === 'object') && typeof value === 'string') {
    return parseStoredArgs(value)
  }

  return column.endsWith('_at') && typeof value === 'number'
    ? new Date(value).toISOString()
    : value
}

function parseStoredArgs(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}
