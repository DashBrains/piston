import path from 'node:path'
import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { type PluginOption, normalizePath } from 'vite'
// Adds the test options to Vite's config type.
import type {} from 'vitest/config'
import {
  applicationPackages,
  databasePackage,
} from '../application-packages.js'
import { autoload, workerEntry } from '../autoload/index.js'
import { databaseBinding } from '../database/binding.js'
import { migrationsDirectory } from '../migrations/directory.js'
import { readMigrations } from '../migrations/read.js'
import { workerSettings } from '../worker-settings.js'

const setup = '.piston/migrate.js'

/** Runs a Piston application's tests inside the Workers runtime. */
export function pistonTest(): PluginOption[] {
  let root = process.cwd()
  let database = false

  return [
    {
      name: 'piston:test',
      config(config) {
        root = path.resolve(config.root ?? process.cwd())
        database = applicationPackages(root).has(databasePackage)

        return {
          test: {
            include: ['test/**/*_test.{ts,tsx}'],
            // Loads the application's classes, which tests use by name.
            setupFiles: database ? [workerEntry, setup] : [workerEntry],
            // With this cache, Cloudflare's plugin reports errors on the wrong
            // line. It would also keep old imports after a class is added.
            fsModuleCache: false,
          },
        }
      },
      configureServer(server) {
        const migrations = normalizePath(path.join(root, migrationsDirectory))

        // Watch mode would otherwise keep the tables from its first run.
        server.watcher.on('all', (_event, file) => {
          if (!normalizePath(file).startsWith(`${migrations}/`)) return

          for (const environment of Object.values(server.environments)) {
            environment.moduleGraph.invalidateAll()
          }
        })
      },
      resolveId(id) {
        if (id === normalizePath(path.join(root, setup))) return `\0${setup}`
      },
      async load(id) {
        if (id !== `\0${setup}`) return

        const migrations = await readMigrations(root)

        return `import { applyD1Migrations, env } from 'cloudflare:test'
await applyD1Migrations(env.DB, ${JSON.stringify(migrations)})`
      },
    },
    autoload(),
    // A function, because `database` is known only after the config hook.
    cloudflareTest(() => ({
      main: workerEntry,
      miniflare: {
        ...workerSettings,
        ...(database && {
          d1Databases: { [databaseBinding]: databaseBinding },
        }),
      },
    })),
  ]
}
