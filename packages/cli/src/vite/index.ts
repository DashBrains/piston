import { cloudflare } from '@cloudflare/vite-plugin'
import { type Plugin, type PluginOption } from 'vite'
import {
  applicationPackages,
  databasePackage,
} from '../application-packages.js'
import { autoload, workerEntry } from '../autoload/index.js'
import { databaseBinding, defaultDatabase } from '../database/binding.js'
import { workerSettings } from '../worker-settings.js'

/** Runs and builds a Piston application with Vite. */
export function piston(): PluginOption[] {
  let database = false

  const packages: Plugin = {
    name: 'piston:packages',
    config: ({ root = process.cwd() }, { command, isPreview, mode }) => {
      database = applicationPackages(root).has(databasePackage)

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
      config: (config) => ({
        ...config,
        worker: {
          ...workerSettings,
          ...config.worker,
          entrypoint: workerEntry,
          ...(database && {
            env: { [databaseBinding]: defaultDatabase, ...config.worker.env },
          }),
        },
      }),
    }),
  ]
}
