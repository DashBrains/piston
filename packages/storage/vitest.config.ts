import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [
    cloudflareTest({
      main: './test/worker.ts',
      miniflare: {
        compatibilityDate: '2026-12-16',
        compatibilityFlags: ['nodejs_compat'],
        durableObjects: {
          FILE_STORE: { className: 'FileStore', useSQLite: true },
        },
        d1Databases: ['DB'],
        r2Buckets: ['BUCKET'],
      },
    }),
  ],
  test: { fsModuleCache: false },
})
