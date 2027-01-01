import * as z from 'zod'
import {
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
    if (sent > 0) {
      terminal.write(
        `Sent ${sent} ${className} migration jobs to ${queue.name} before the command failed.`,
      )
    }

    // The table comes with the first class that has static lookup.
    if (!/no such table: registered_objects/.test(String(cause))) throw cause
  }

  if (sent === 0) {
    terminal.write(
      `No ${className} objects are registered. Piston can list only the objects of a class with static lookup. Other objects migrate when they next wake.`,
    )

    return
  }

  terminal.write(
    `Sent ${sent} ${className} migration ${sent === 1 ? 'job' : 'jobs'} to ${queue.name}.`,
  )

  terminal.write(`See failures with piston jobs failed ${environment}.`)
}
