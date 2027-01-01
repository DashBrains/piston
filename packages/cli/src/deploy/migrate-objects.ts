import * as z from 'zod'
import {
  type DeployedApplication,
  deployedApplication,
  liveDatabase,
  liveJobsQueue,
} from './deployed-application.js'
import { liveObjectClasses } from './object-classes.js'
import { liveObjectMigrations } from './object-migrations.js'
import { sendJobs } from './queue-messages.js'
import { terminal } from './terminal.js'

// Each message can hold the whole 5 KB record, and a batch 256 KB.
const pageSize = 40

const registryPage = z.tuple([
  z.object({
    success: z.literal(true),
    results: z.array(
      z.object({ id: z.int().positive(), uuid: z.string().min(1) }),
    ),
  }),
])

const queues = z.array(
  z.object({
    queue_name: z.string(),
    consumers: z
      .array(z.object({ script_name: z.string().optional() }))
      .optional(),
  }),
)

export async function migrateObjects(
  root: string,
  className: string,
  environment: string,
): Promise<void> {
  const application = await deployedApplication(root, environment)
  const { cf, live, worker } = application

  if (!liveObjectClasses(live).includes(className)) {
    throw new Error(
      `The deployed Worker ${worker} has no Durable Object class named ${className}.`,
    )
  }

  const versions = liveObjectMigrations(live).get(className) ?? []

  if (versions.length === 0) {
    terminal.write(
      `${className} has no migrations in the deployed Worker ${worker}.`,
    )

    return
  }

  const database = liveDatabase(application)
  const queue = await liveJobsQueue(application)
  const failureLocation = await failures(application)
  const sql = `SELECT id, uuid FROM registered_objects WHERE object_class = ? AND state = 'ready' AND id > ? ORDER BY id LIMIT ${pageSize}`
  let after = 0
  let sent = 0

  try {
    for (;;) {
      const [{ results }] = await cf.read(
        'd1 query',
        [database, '--sql', sql, '--params', className, String(after)],
        registryPage,
      )

      const last = results.at(-1)

      if (last === undefined) break

      await sendJobs(
        cf,
        queue.id,
        results.map(({ uuid }) => ({
          job: '~piston:migrate-object',
          args: { versions },
          object: { class: className, name: uuid },
        })),
      )

      sent += results.length
      after = last.id

      if (results.length < pageSize) break
    }
  } catch (cause) {
    // The table comes with the first class that has static lookup.
    if (/no such table: registered_objects/.test(String(cause))) {
      throw new Error(notRegistered(className), { cause })
    }

    if (sent === 0) throw cause

    throw new Error(
      `Sent ${sent} ${className} migration jobs to ${queue.name} before the command failed. ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause },
    )
  }

  if (sent === 0) {
    terminal.write(notRegistered(className))

    return
  }

  terminal.write(
    `Sent ${sent} ${className} migration ${sent === 1 ? 'job' : 'jobs'} to ${queue.name}.`,
  )

  terminal.write(failureLocation)
}

function notRegistered(className: string): string {
  return `No ${className} objects are registered. Piston can list only the objects of a class with static lookup. Other objects migrate when they next wake.`
}

async function failures({
  cf,
  live,
  worker,
  environment,
}: DeployedApplication): Promise<string> {
  const name = live.bindings.find(
    ({ name, type }) => name === 'FAILED_JOBS' && type === 'queue',
  )?.queue_name

  if (!name)
    throw new Error(
      `The deployed Worker ${worker} has no FAILED_JOBS queue binding.`,
    )

  const result = await cf.read('queues list', ['--name', name], queues)
  const queue = result.find(({ queue_name }) => queue_name === name)

  return queue?.consumers?.some(({ script_name }) => script_name === worker)
    ? `See failures with piston jobs failed ${environment}.`
    : `Failures wait in the ${name} queue. The deployed Worker has no FailedJob consumer.`
}
