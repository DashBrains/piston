import { pistonTest } from './dist/vitest/index.js'

export default {
  test: {
    projects: [
      { test: { name: 'tools', include: ['test/*.test.ts'] } },
      {
        root: './test/fixtures/circular',
        plugins: [pistonTest()],
        test: { name: 'workers' },
      },
    ],
  },
}
