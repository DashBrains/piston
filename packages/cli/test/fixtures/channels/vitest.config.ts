import { fileURLToPath } from 'node:url'
import { pistonTest } from '../../../dist/vitest/index.js'

export default {
  root: import.meta.dirname,
  plugins: [pistonTest()],
  resolve: {
    alias: {
      '@pistonjs/cli/testing': fileURLToPath(
        new URL('../../../dist/testing/index.js', import.meta.url),
      ),
    },
  },
  test: { name: 'channels' },
}
