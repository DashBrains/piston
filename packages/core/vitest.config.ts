import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [
    cloudflareTest({
      miniflare: {
        compatibilityDate: '2026-12-16',
        compatibilityFlags: ['nodejs_compat'],
        bindings: {
          SECRET_KEY: 'a test secret with more than 32 characters',
        },
      },
    }),
  ],
  test: { fsModuleCache: false },
})
