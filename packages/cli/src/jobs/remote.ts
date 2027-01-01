import * as z from 'zod'
import {
  type DeployedApplication,
  deployedApplication,
  liveDatabase,
  liveJobsQueue,
} from '../deploy/deployed-application.js'
import { sendJobs } from '../deploy/queue-messages.js'
import { jobsNotFound } from './format.js'
import { type RetryTarget } from './retry.js'

// A row can hold 128 KB of arguments, and Piston reads cf's output at once.
const pageSize = 20

const rowSchema = z.looseObject({ id: z.int().positive() })

const storedJob = z.object({
  job: z.string(),
  args: z.string(),
  object: z.string().nullish(),
})

type Row = z.output<typeof rowSchema>

/** Reads the `failed_jobs` table of a deployed application. */
export async function readRemoteFailedJobs(
  root: string,
  environment: string,
): Promise<readonly Row[]> {
  const application = await deployedApplication(root, environment)
  const rows: Row[] = []

  for await (const row of readRows(application, await readIds(application))) {
    rows.push(row)
  }

  return rows
}

/** Sends stored jobs to the live `JOBS` queue and deletes their records. */
export async function retryRemoteFailedJobs(
  root: string,
  environment: string,
  target: RetryTarget,
): Promise<number> {
  const application = await deployedApplication(root, environment)
  const { cf } = application
  // A job that fails again adds a record, so choose the records before sending.
  const existing = new Set(await readIds(application))
  const ids = target.all ? [...existing] : target.ids
  const missing = ids.filter((id) => !existing.has(id))

  if (missing.length > 0) throw jobsNotFound(missing)

  if (ids.length === 0) {
    process.stdout.write('No failed jobs.\n')

    return 0
  }

  const queue = await liveJobsQueue(application)
  let failed = false

  for await (const row of readRows(application, ids)) {
    const { id } = row
    // The table belongs to the application, so its columns can differ.
    const stored = storedJob.safeParse(row)

    if (!stored.success) {
      failed = true

      process.stderr.write(
        `Failed #${id}: The record needs the text columns job and args.\n`,
      )

      continue
    }

    const { job, args, object } = stored.data

    try {
      const target = object ? JSON.parse(object) : null
      const message = { job, args: JSON.parse(args) }

      await sendJobs(cf, queue.id, [
        target === null ? message : { ...message, object: target },
      ])
    } catch (cause) {
      failed = true
      process.stderr.write(`Failed #${id} (${job}): ${errorMessage(cause)}\n`)
      continue
    }

    try {
      await query(application, `DELETE FROM failed_jobs WHERE id = ${id}`)
    } catch (cause) {
      failed = true

      process.stderr.write(
        `Sent #${id} (${job}) to ${queue.name}, but its record is still in failed_jobs. Another retry sends it again. ${errorMessage(cause)}\n`,
      )

      continue
    }

    process.stdout.write(`Sent #${id} (${job}) to ${queue.name}.\n`)
  }

  return failed ? 1 : 0
}

async function readIds(application: DeployedApplication): Promise<number[]> {
  const rows = await query(
    application,
    'SELECT id FROM failed_jobs ORDER BY id',
  )

  return rows.map(({ id }) => id)
}

async function* readRows(
  application: DeployedApplication,
  ids: readonly number[],
): AsyncGenerator<Row> {
  for (let start = 0; start < ids.length; start += pageSize) {
    const page = ids.slice(start, start + pageSize).join(', ')

    yield* await query(
      application,
      `SELECT * FROM failed_jobs WHERE id IN (${page}) ORDER BY id`,
    )
  }
}

async function query(
  application: DeployedApplication,
  sql: string,
): Promise<readonly Row[]> {
  const { cf, environment } = application

  try {
    const [{ results }] = await cf.read(
      'd1 query',
      [liveDatabase(application), '--sql', sql],
      z.tuple([
        z.object({ success: z.literal(true), results: z.array(rowSchema) }),
      ]),
    )

    return results
  } catch (cause) {
    if (/no such table: failed_jobs/.test(errorMessage(cause))) {
      throw new Error(
        `The failed_jobs table does not exist. Run piston generate failed-jobs if the application has no FailedJob model, then piston db migrate ${environment}.`,
        { cause },
      )
    }

    throw cause
  }
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}
