import { cloudflare } from '@cloudflare/vite-plugin'
import { type PluginOption } from 'vite'
import { autoload, workerEntry } from '../autoload/index.js'
import { workerSettings } from '../worker-settings.js'

/** Runs and builds a Piston application with Vite. */
export function piston(): PluginOption[] {
  return [
    autoload(),
    cloudflare({
      config: (config) => ({
        ...config,
        worker: {
          ...workerSettings,
          ...config.worker,
          entrypoint: workerEntry,
        },
      }),
    }),
  ]
}
