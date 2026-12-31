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
          { className: 'Empty', useSQLite: true },
          { className: 'Outlet', useSQLite: true },
          { className: 'Store', useSQLite: true },
          { className: 'TenantStore', useSQLite: true },
          { className: 'WakeStore', useSQLite: true },
          { className: 'RegistryStore', useSQLite: true },
          { className: 'RegistryOutlet', useSQLite: true },
          { className: 'RegistryBroken', useSQLite: true },
        ],
        bindings: { APP_NAME: 'piston-inside' },
        d1Databases: ['DB'],
      },
    }),
  ],
  test: { fsModuleCache: false },
})
