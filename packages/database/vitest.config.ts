import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [
    cloudflareTest({
      main: './test/password-object.ts',
      miniflare: {
        compatibilityDate: '2026-12-16',
        compatibilityFlags: ['nodejs_compat'],
        d1Databases: ['DB'],
        durableObjects: {
          PASSWORD_OBJECT: { className: 'PasswordObject', useSQLite: true },
        },
        bindings: { SECRET_KEY: 'piston-database-test-key-for-signed-tokens' },
      },
    }),
  ],
  test: { fsModuleCache: false },
})
