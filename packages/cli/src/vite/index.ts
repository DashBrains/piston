import { existsSync, realpathSync } from 'node:fs'
import { cloudflare } from '@cloudflare/vite-plugin'
import { type Plugin, type PluginOption, normalizePath } from 'vite'
import {
  applicationPackages,
  databasePackage,
  jobsPackage,
  storagePackage,
} from '../application-packages.js'
import { type AppClasses, findAppClasses } from '../autoload/app-classes.js'
import { autoload, workerEntry } from '../autoload/index.js'
import {
  findObjectClasses,
  objectsChanged,
  objectsDirectory,
} from '../autoload/objects.js'
import { withDatabase } from '../database/binding.js'
import { configureJobQueues } from '../jobs/queues.js'
import { trackLocalServer } from '../local-server.js'
import { objectsMigrationsDirectory } from '../migrations/directory.js'
import {
  type ScheduleConfig,
  readSchedule,
  scheduleFile,
} from '../schedules/read.js'
import { withStorage } from '../storage/binding.js'
import {
  cloudflareConfigFile,
  workerNameForMode,
  workerSettings,
} from '../worker-settings.js'
import {
  type SettingsPluginApi,
  queuesWithoutName,
  settingsPlugin,
} from './default-queues.js'
import { withObjects } from './object-exports.js'
import { restartOnChange } from './restart.js'

/** Runs and builds a Piston application with Vite. */
export function piston(): PluginOption[] {
  let database = false
  let jobs = false
  let failedJobs = false
  let failedQueueName: string | undefined
  let defaultQueues: readonly string[] = []
  let storage = false
  let objects: AppClasses = new Map()
  let schedule: ScheduleConfig | undefined
  let workerName = (name: string): string => name

  const packages: Plugin<SettingsPluginApi> = {
    name: settingsPlugin,
    api: { defaultQueues: () => defaultQueues },
    async config(config, { command, isPreview, mode }) {
      const root = normalizePath(realpathSync(config.root ?? process.cwd()))
      const configured = existsSync(`${root}/${cloudflareConfigFile}`)

      workerName = (name) => workerNameForMode(name, mode, configured)
      const dependencies = applicationPackages(root)
      const classes = findAppClasses(root)
      database = dependencies.has(databasePackage)
      jobs = dependencies.has(jobsPackage)
      failedJobs = jobs && classes.has('FailedJob')
      failedQueueName = undefined
      storage = dependencies.has(storagePackage)
      objects = findObjectClasses(root, classes, dependencies)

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
    configEnvironment(name) {
      if (name === 'client' || failedQueueName === undefined) return

      return {
        define: {
          'import.meta.PISTON_FAILED_QUEUE': JSON.stringify(failedQueueName),
        },
      }
    },
    configureServer(server) {
      const { root } = server.config
      const app = `${root}/app/`

      trackLocalServer(root, server)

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
            objectsMayHaveChanged(root, objects)),
      )
    },
    configurePreviewServer(server) {
      trackLocalServer(server.config.root, server)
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
          name: workerName(config.worker.name),
          entrypoint: workerEntry,
        }

        if (database) worker.env = withDatabase(worker.env)
        if (storage) worker.env = withStorage(worker.env)

        if (jobs) {
          defaultQueues = queuesWithoutName(worker.env)
          failedQueueName = configureJobQueues(worker, failedJobs)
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

function objectsMayHaveChanged(root: string, before: AppClasses): boolean {
  try {
    return objectsChanged(root, before)
  } catch {
    // The restart fails with the same error, logs it and keeps this server.
    return true
  }
}
