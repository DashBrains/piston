import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { type PluginOption } from 'vite'
// Adds the test options to Vite's config type.
import type {} from 'vitest/config'
import { autoload, workerEntry } from '../autoload/index.js'
import { workerSettings } from '../worker-settings.js'

/** Runs a Piston application's tests inside the Workers runtime. */
export function pistonTest(): PluginOption[] {
  return [
    {
      name: 'piston:test',
      config: () => ({
        test: {
          include: ['test/**/*_test.ts'],
          // Loads the application's classes, which tests use by name.
          setupFiles: [workerEntry],
          // With this cache, Cloudflare's plugin reports errors on the wrong
          // line. It would also keep old imports after a class is added.
          fsModuleCache: false,
        },
      }),
    },
    autoload(),
    cloudflareTest({ main: workerEntry, miniflare: workerSettings }),
  ]
}
