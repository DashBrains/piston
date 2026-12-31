import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [
    cloudflareTest({
      main: './test/worker.ts',
      miniflare: {
        compatibilityDate: '2026-12-16',
        compatibilityFlags: ['nodejs_compat'],
        additionalUnboundDurableObjects: [
          { className: 'Counter', useSQLite: true },
          { className: 'Library', useSQLite: true },
        ],
        d1Databases: ['DB'],
      },
    }),
  ],
  test: { fsModuleCache: false },
})
