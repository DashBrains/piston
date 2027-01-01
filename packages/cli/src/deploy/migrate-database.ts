import { deployedApplication, liveDatabase } from './deployed-application.js'
import { reportDestructiveChanges } from './destructive.js'
import { migrateDatabase, planDatabaseMigrations } from './migrations.js'
import { terminal } from './terminal.js'

/** Applies pending migrations to a deployed environment without publishing. */
export async function migrateDeployedDatabase(
  root: string,
  environment: string,
  allowDestructive: boolean,
): Promise<void> {
  const application = await deployedApplication(root, environment)
  const databaseId = liveDatabase(application)

  const plan = await planDatabaseMigrations({
    cf: application.cf,
    root,
    worker: application.worker,
    id: databaseId,
  })

  if (plan === undefined) {
    terminal.write('No pending migrations.')

    return
  }

  reportDestructiveChanges({ allowDestructive, database: plan.changes })

  await migrateDatabase({
    cf: application.cf,
    databaseId,
    live: application.live,
    pending: plan.pending,
  })
}
