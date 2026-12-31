import { cloudflare, type WorkerConfig } from '@cloudflare/vite-plugin'
import { resolveConfig } from 'vite'
import { workerEntry } from '../autoload/index.js'
import { workerSettings } from '../worker-settings.js'
import { databaseBinding, defaultDatabase } from './binding.js'

/**
 * Reads the settings that Cloudflare's Vite plugin works out, because its
 * local database is named after the Worker.
 */
export async function databaseWorkerConfig(root: string): Promise<{
  worker: WorkerConfig
  binding: typeof defaultDatabase & { id?: string | undefined }
}> {
  let worker: WorkerConfig | undefined

  await resolveConfig(
    {
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: cloudflare({
        types: { generate: false },
        config(config) {
          worker = { ...workerSettings, ...config.worker }

          return {
            ...config,
            worker: { ...config.worker, entrypoint: workerEntry },
          }
        },
      }),
    },
    'serve',
  )

  if (!worker) {
    throw new Error('Cloudflare did not resolve a Worker configuration.')
  }

  const binding = worker.env?.[databaseBinding]

  if (binding && binding.type !== 'd1') {
    throw new Error('The Worker binding DB must be a D1 database.')
  }

  return {
    worker,
    binding: {
      ...defaultDatabase,
      id: binding?.id,
    },
  }
}
