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
          CACHE_SOURCE: { className: 'CacheSource', useSQLite: true },
        },
        serviceBindings: { SERVICE: () => new Response('service') },
        d1Databases: ['DB'],
        kvNamespaces: ['CACHE'],
        r2Buckets: ['BUCKET', 'BACKUPS'],
        bindings: {
          LABEL: 'storage-test',
          SECRET_KEY: 'piston-storage-unit-test-secret-key',
        },
      },
    }),
  ],
  test: { fsModuleCache: false },
})
