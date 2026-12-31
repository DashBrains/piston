import { realpathSync } from 'node:fs'
import { cloudflare } from '@cloudflare/vite-plugin'
import { type Plugin, type PluginOption, normalizePath } from 'vite'
import {
  applicationPackages,
  databasePackage,
  jobsPackage,
} from '../application-packages.js'
import { findAppClasses } from '../autoload/app-classes.js'
import { autoload, workerEntry } from '../autoload/index.js'
import { databaseBinding, defaultDatabase } from '../database/binding.js'
import {
  type ScheduleConfig,
  readSchedule,
  scheduleFile,
} from '../schedules/read.js'
import { workerSettings } from '../worker-settings.js'

const maxQueueName = 63

/** Runs and builds a Piston application with Vite. */
export function piston(): PluginOption[] {
  let database = false
  let jobs = false
  let failedJobs = false
  let schedule: ScheduleConfig | undefined

  const packages: Plugin = {
    name: 'piston:packages',
    async config(config, { command, isPreview, mode }) {
      const root = normalizePath(realpathSync(config.root ?? process.cwd()))
      const dependencies = applicationPackages(root)
      database = dependencies.has(databasePackage)
      jobs = dependencies.has(jobsPackage)
      failedJobs = jobs && findAppClasses(root).has('FailedJob')

      schedule = isPreview
        ? undefined
        : await readSchedule(root, { mode, resolve: config.resolve })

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
      const { root, logger } = server.config

      const files = new Set([
        `${root}/${scheduleFile}`,
        ...(schedule?.files ?? []),
      ])

      // The Worker's queues and cron triggers only change with a new server.
      server.watcher.on('all', (_event, changed) => {
        if (
          !files.has(normalizePath(changed)) &&
          failedJobs === (jobs && findAppClasses(root).has('FailedJob'))
        ) {
          return
        }

        void server.restart().catch((error: unknown) => {
          logger.error(String(error))
        })
      })
    },
  }

  return [
    autoload(),
    packages,
    cloudflare({
      config: (config) => {
        const worker = {
          ...workerSettings,
          ...config.worker,
          entrypoint: workerEntry,
        }

        if (database) {
          worker.env = { [databaseBinding]: defaultDatabase, ...worker.env }
        }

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

        return { ...config, worker }
      },
    }),
  ]
}
