import { realpathSync } from 'node:fs'
import { cloudflare } from '@cloudflare/vite-plugin'
import { type Plugin, type PluginOption, normalizePath } from 'vite'
import {
  applicationPackages,
  databasePackage,
  jobsPackage,
} from '../application-packages.js'
import { type AppClasses, findAppClasses } from '../autoload/app-classes.js'
import { autoload, workerEntry } from '../autoload/index.js'
import {
  findObjectClasses,
  hasObjectLookup,
  objectsChanged,
  objectsDirectory,
} from '../autoload/objects.js'
import { withDatabase } from '../database/binding.js'
import { objectsMigrationsDirectory } from '../migrations/directory.js'
import {
  type ScheduleConfig,
  readSchedule,
  scheduleFile,
} from '../schedules/read.js'
import { cloudflareConfigFile, workerSettings } from '../worker-settings.js'
import { withObjects } from './object-exports.js'
import { restartOnChange } from './restart.js'

const maxQueueName = 63

/** Runs and builds a Piston application with Vite. */
export function piston(): PluginOption[] {
  let database = false
  let jobs = false
  let failedJobs = false
  let objects: AppClasses = new Map()
  let registry = false
  let schedule: ScheduleConfig | undefined

  const packages: Plugin = {
    name: 'piston:packages',
    async config(config, { command, isPreview, mode }) {
      const root = normalizePath(realpathSync(config.root ?? process.cwd()))
      const dependencies = applicationPackages(root)
      const classes = findAppClasses(root)
      database = dependencies.has(databasePackage)
      jobs = dependencies.has(jobsPackage)
      failedJobs = jobs && classes.has('FailedJob')
      objects = findObjectClasses(root, classes, dependencies)
      registry = database && objects.size > 0 && hasObjectLookup(root, classes)

      schedule = isPreview ? undefined : await readSchedule(root, mode, config)

      return {
        define: {
          'import.meta.PISTON_DEV_ERROR_PAGES':
            command === 'serve' &&
            isPreview === false &&
            mode === 'development',
        },
      }
    },
    configureServer(server) {
      const { root } = server.config
      const app = `${root}/app/`

      const files = new Set([
        `${root}/${scheduleFile}`,
        ...(schedule?.files ?? []),
      ])

      restartOnChange(
        server,
        (event, file) =>
          files.has(file) ||
          // Cloudflare's plugin watches this file once it exists.
          (event === 'add' && file === `${root}/${cloudflareConfigFile}`) ||
          (jobs &&
            event !== 'change' &&
            file.startsWith(app) &&
            file.endsWith('/failed_job.ts')) ||
          (database &&
            objects.size > 0 &&
            file.startsWith(`${root}/${objectsMigrationsDirectory}/`) &&
            file.endsWith('.sql')) ||
          (file.startsWith(`${root}/${objectsDirectory}`) &&
            objectsMayHaveChanged(root, objects, database, registry)),
      )
    },
  }

  return [
    autoload(),
    packages,
    cloudflare({
      types: { generate: false },
      config: (config) => {
        const worker = {
          ...workerSettings,
          ...config.worker,
          entrypoint: workerEntry,
        }

        if (database) worker.env = withDatabase(worker.env)

        if (jobs) {
          for (const name of ['JOBS', 'FAILED_JOBS']) {
            if (worker.env !== undefined && name in worker.env) {
              throw new Error(
                `Piston sets the ${name} binding. Use another name in cloudflare.config.ts.`,
              )
            }
          }

          const queue = `${worker.name}-jobs`
          const failedQueue = `${queue}-failed`

          if (failedQueue.length > maxQueueName) {
            throw new Error(
              `The queue name ${failedQueue} has ${failedQueue.length} characters. Cloudflare allows ${maxQueueName}, so shorten the Worker name.`,
            )
          }

          for (const trigger of worker.triggers ?? []) {
            if (
              trigger.type === 'queue' &&
              [queue, failedQueue].includes(trigger.name)
            ) {
              throw new Error(
                `Piston sets the consumer of the queue ${trigger.name}. Remove its trigger from cloudflare.config.ts.`,
              )
            }
          }

          worker.env = {
            ...worker.env,
            JOBS: { type: 'queue', name: queue },
            FAILED_JOBS: { type: 'queue', name: failedQueue },
          }

          worker.triggers = [
            ...(worker.triggers ?? []),
            {
              type: 'queue',
              name: queue,
              maxRetries: 100,
              // Jobs in one batch would share its CPU limit and its crashes.
              maxBatchSize: 1,
              deadLetterQueue: failedQueue,
            },
            ...(failedJobs
              ? [
                  {
                    type: 'queue' as const,
                    name: failedQueue,
                    maxRetries: 100,
                    maxBatchSize: 1,
                  },
                ]
              : []),
          ]
        }

        if (schedule !== undefined && schedule.crons.length > 0) {
          const { cronKey, crons } = schedule
          const triggers = worker.triggers ?? []

          const configured = new Set(
            triggers.flatMap((trigger) =>
              trigger.type === 'scheduled' ? [cronKey(trigger.schedule)] : [],
            ),
          )

          worker.triggers = [
            ...triggers,
            ...crons
              .filter((cron) => !configured.has(cronKey(cron)))
              .map((cron) => ({ type: 'scheduled' as const, schedule: cron })),
          ]
        }

        if (objects.size > 0) {
          worker.exports = withObjects(worker.exports, objects)
        }

        return { ...config, worker }
      },
    }),
  ]
}

function objectsMayHaveChanged(
  root: string,
  before: AppClasses,
  database: boolean,
  registry: boolean,
): boolean {
  try {
    return (
      objectsChanged(root, before) ||
      (database && registry !== hasObjectLookup(root, findAppClasses(root)))
    )
  } catch {
    // The restart fails with the same error, logs it and keeps this server.
    return true
  }
}
