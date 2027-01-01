import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { generatedNotice, writeIfChanged } from '../autoload/generated-files.js'
import { databaseBinding } from '../database/binding.js'
import { readMigrations } from '../migrations/read.js'
import { scheduleFile } from '../schedules/read.js'

export const storageSetup = '.piston/test-storage.js'

interface SetupOptions {
  readonly database: boolean
  readonly jobs: boolean
  readonly objects: boolean
}

export async function writeStorageSetup(
  root: string,
  options: SetupOptions,
): Promise<void> {
  const file = path.join(root, storageSetup)
  const content = await renderStorageSetup(root, options)

  mkdirSync(path.dirname(file), { recursive: true })
  writeIfChanged(file, content)
}

async function renderStorageSetup(
  root: string,
  { database, jobs, objects }: SetupOptions,
): Promise<string> {
  const schedule = jobs && existsSync(path.join(root, scheduleFile))

  try {
    const migrations = database ? await readMigrations(root) : []

    const cloudflareTestImports = [
      ...(database ? ['applyD1Migrations', 'env'] : []),
      'reset',
      ...(objects ? ['runInDurableObject'] : []),
    ]

    const testingImports = [
      ...(jobs ? ['withRecordedJobs'] : []),
      ...(objects ? ['setObjectRunner'] : []),
    ]

    return [
      generatedNotice,
      `import { ${cloudflareTestImports.join(', ')} } from 'cloudflare:test'`,
      `import { aroundEach } from 'vitest'`,
      ...(testingImports.length > 0
        ? [
            `import { ${testingImports.join(', ')} } from '@pistonjs/cli/testing'`,
          ]
        : []),
      ...(jobs
        ? [
            `import { runQueuedJob } from '@pistonjs/jobs/worker'`,
            `import * as classes from './loaded-classes.js'`,
          ]
        : []),
      ...(objects
        ? [
            `import { durableObjectStub, runObjectTimers, runWithObjectInstance } from '@pistonjs/objects/worker'`,
          ]
        : []),
      ...(schedule
        ? [
            `import { cronKey } from '@pistonjs/jobs/schedule'`,
            `import schedule from '../config/schedule.js'`,
            `import worker from './worker.js'`,
          ]
        : []),
      // The plugin has no public function for this. Its version is pinned.
      `import { waitForGlobalWaitUntil } from 'cloudflare:test-internal'`,
      '',
      ...(database
        ? ["globalThis[Symbol.for('piston.test.passwords')] = true", '']
        : []),
      ...(objects
        ? [
            'setObjectRunner({ runInDurableObject, durableObjectStub, runWithObjectInstance, runObjectTimers })',
            '',
          ]
        : []),
      ...(schedule
        ? [
            'const testSchedule = {',
            '  cronKey,',
            '  crons: schedule.map(({ cron }) => cron),',
            '  scheduled: worker.scheduled,',
            '}',
            '',
          ]
        : []),
      'aroundEach(async (runTest) => {',
      '  await reset()',
      ...(database
        ? [
            `  await applyD1Migrations(env.${databaseBinding}, ${JSON.stringify(migrations)})`,
          ]
        : []),
      // Work left by a request would write into the next test's storage.
      ...(jobs
        ? [
            '  await withRecordedJobs(async () => {',
            '    try {',
            '      await runTest()',
            '    } finally {',
            '      await waitForGlobalWaitUntil()',
            '    }',
            `  }, (message) => runQueuedJob(classes, message)${schedule ? ', testSchedule' : ''})`,
          ]
        : ['  await runTest()', '  await waitForGlobalWaitUntil()']),
      '})',
      '',
    ].join('\n')
  } catch (error) {
    // Report a failed read in the next run, without keeping the old SQL.
    return `${generatedNotice}\nthrow new Error(${JSON.stringify(String(error))})\n`
  }
}
