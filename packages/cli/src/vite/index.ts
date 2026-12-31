import { cloudflare } from '@cloudflare/vite-plugin'
import { type Plugin, type PluginOption } from 'vite'
import {
  applicationPackages,
  databasePackage,
  jobsPackage,
} from '../application-packages.js'
import { findAppClasses } from '../autoload/app-classes.js'
import { autoload, workerEntry } from '../autoload/index.js'
import { databaseBinding, defaultDatabase } from '../database/binding.js'
import { workerSettings } from '../worker-settings.js'

const maxQueueName = 63

/** Runs and builds a Piston application with Vite. */
export function piston(): PluginOption[] {
  let database = false
  let jobs = false
  let failedJobs = false

  const packages: Plugin = {
    name: 'piston:packages',
    config: ({ root = process.cwd() }, { command, isPreview, mode }) => {
      const dependencies = applicationPackages(root)
      database = dependencies.has(databasePackage)
      jobs = dependencies.has(jobsPackage)
      failedJobs = jobs && findAppClasses(root).has('FailedJob')

      return {
        define: {
          'import.meta.PISTON_DEV_ERROR_PAGES':
            command === 'serve' &&
            isPreview === false &&
            mode === 'development',
        },
      }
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

        return { ...config, worker }
      },
    }),
  ]
}
