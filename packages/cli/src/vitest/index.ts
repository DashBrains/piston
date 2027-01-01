import { realpathSync } from 'node:fs'
import path from 'node:path'
import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { type PluginOption, normalizePath } from 'vite'
// Adds the test options to Vite's config type.
import type {} from 'vitest/config'
import {
  applicationPackages,
  databasePackage,
  jobsPackage,
  objectsPackage,
  storagePackage,
} from '../application-packages.js'
import { type AppClasses, findAppClasses } from '../autoload/app-classes.js'
import { writeObjectsFile } from '../autoload/generated-files.js'
import { autoload, workerEntry } from '../autoload/index.js'
import {
  findObjectClasses,
  objectsChanged,
  objectsDirectory,
} from '../autoload/objects.js'
import { databaseBinding } from '../database/binding.js'
import {
  migrationsDirectory,
  objectsMigrationsDirectory,
} from '../migrations/directory.js'
import { scheduleFile } from '../schedules/read.js'
import { storageBinding } from '../storage/binding.js'
import { restartOnChange } from '../vite/restart.js'
import { cloudflareConfigFile, workerSettings } from '../worker-settings.js'
import {
  formatUnsupportedBindings,
  normalizeFilePath,
  readTestBindings,
  testSecretKey,
} from './bindings.js'
import { storageSetup, writeStorageSetup } from './storage-setup.js'

/** Runs a Piston application's tests inside the Workers runtime. */
export function pistonTest(): PluginOption[] {
  let root = process.cwd()
  let database = false
  let jobs = false
  let objects = false
  let storage = false
  let readBindings: () => ReturnType<typeof readTestBindings>
  let objectClasses: AppClasses = new Map()
  let testBindings: Awaited<ReturnType<typeof readTestBindings>>

  return [
    {
      name: 'piston:test',
      async config(config, { mode }) {
        root = normalizePath(realpathSync(config.root ?? process.cwd()))
        const dependencies = applicationPackages(root)
        database = dependencies.has(databasePackage)
        jobs = dependencies.has(jobsPackage)
        objects = dependencies.has(objectsPackage)
        storage = dependencies.has(storagePackage)

        const classes = findAppClasses(root)
        const failedJobs = jobs && classes.has('FailedJob')
        objectClasses = findObjectClasses(root, classes, dependencies)

        readBindings = () =>
          readTestBindings(root, mode, { database, jobs, failedJobs, storage })

        testBindings = await readBindings()

        await writeStorageSetup(root, { database, jobs, objects })

        return {
          test: {
            include: ['test/**/*_test.{ts,tsx}'],
            // Loads the application's classes, which tests use by name.
            setupFiles: [workerEntry, storageSetup],
            coverage: { provider: 'istanbul' },
            // With this cache, Cloudflare's plugin reports errors on the wrong
            // line. It would also keep old imports after a class is added.
            fsModuleCache: false,
          },
        }
      },
      configResolved(resolvedConfig) {
        for (const file of testBindings?.files ?? []) {
          if (!resolvedConfig.configFileDependencies.includes(file)) {
            resolvedConfig.configFileDependencies.push(file)
          }
        }
      },
      configureVitest({ project, vitest }) {
        // Concurrent tests in one file share the same storage.
        project.config.maxConcurrency = 1

        // Register the storage hook before hooks in the application's setup files.
        const setup = path.posix.join(root, storageSetup)
        project.config.sequence.setupFiles = 'list'

        project.config.setupFiles = [
          setup,
          ...project.config.setupFiles.filter((file) => file !== setup),
        ]

        if (testBindings !== undefined && testBindings.unsupported.length > 0) {
          vitest.logger.warn(
            formatUnsupportedBindings(testBindings.unsupported),
          )
        }

        if (vitest.config.watch) {
          const config = path.posix.join(root, cloudflareConfigFile)
          const loaded = new Set(testBindings?.files)
          vitest.vite.watcher.add([config, ...loaded])

          // Vitest restarts by itself only for its own config file. It stops
          // when the new configuration is wrong, so read the bindings first.
          restartOnChange(
            vitest.vite,
            (event, changed) => {
              const file = normalizeFilePath(changed)

              // The watcher also reports files that exist as added.
              return loaded.has(file)
                ? event !== 'add'
                : file === config && event !== 'unlink'
            },
            readBindings,
          )
        }
      },
      configureServer(server) {
        const migrations = path.posix.join(root, migrationsDirectory)
        const objectMigrations = `${path.posix.join(root, objectsMigrationsDirectory)}/`
        let pending = Promise.resolve()

        // workerd learns the names of the Durable Objects when it starts.
        restartOnChange(server, (_event, file) => {
          if (!file.startsWith(`${root}/${objectsDirectory}`)) return false

          try {
            return objectsChanged(root, objectClasses)
          } catch {
            // Autoloading reports the mistake. The next edit compares again.
            return false
          }
        })

        // Vitest reruns the project's tests when a setup file changes.
        server.watcher.on('all', (event, file) => {
          if (event !== 'add' && event !== 'change' && event !== 'unlink')
            return

          const changed = normalizePath(file)

          const isMigration =
            database &&
            path.posix.dirname(changed) === migrations &&
            changed.endsWith('.sql')

          const isObjectMigration =
            database &&
            objects &&
            changed.startsWith(objectMigrations) &&
            changed.endsWith('.sql')

          const isSchedule =
            jobs &&
            event !== 'change' &&
            changed === path.posix.join(root, scheduleFile)

          if (!isMigration && !isObjectMigration && !isSchedule) return

          pending = pending
            .then(async () => {
              if (isObjectMigration) {
                await writeObjectsFile(root, objectClasses, {
                  database,
                  jobs,
                  storage,
                })
              }

              if (isMigration || isSchedule) {
                await writeStorageSetup(root, { database, jobs, objects })
              }
            })
            .catch((error: unknown) => {
              server.config.logger.error(String(error))
            })
        })
      },
    },
    autoload({ tests: true }),
    // A function, because bindings and classes are known only after config.
    cloudflareTest(() => {
      const kvNamespaces = testBindings?.kvNamespaces ?? {}
      const ratelimits = testBindings?.ratelimits ?? {}

      const r2Buckets = {
        ...testBindings?.r2Buckets,
        ...(storage && { [storageBinding]: storageBinding }),
      }

      return {
        main: workerEntry,
        miniflare: {
          ...workerSettings,
          bindings: {
            SECRET_KEY: testSecretKey,
            ...testBindings?.bindings,
          },
          ...(database && {
            d1Databases: { [databaseBinding]: databaseBinding },
          }),
          ...(Object.keys(kvNamespaces).length > 0 && { kvNamespaces }),
          ...(Object.keys(r2Buckets).length > 0 && { r2Buckets }),
          ...(Object.keys(ratelimits).length > 0 && { ratelimits }),
          ...(objectClasses.size > 0 && {
            additionalUnboundDurableObjects: [...objectClasses.keys()].map(
              (className) => ({ className, useSQLite: true }),
            ),
          }),
        },
      }
    }),
  ]
}
