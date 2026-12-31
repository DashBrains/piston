import { pistonTest } from './dist/vitest/index.js'

export default {
  test: {
    projects: [
      {
        test: {
          name: 'tools',
          include: ['test/*.test.ts', 'test/generators/*.test.ts'],
          // These tests build applications and start the Workers runtime.
          testTimeout: 30_000,
        },
      },
      {
        root: './test/fixtures/app',
        plugins: [pistonTest()],
        test: { name: 'workers' },
      },
      {
        root: './test/fixtures/views',
        plugins: [pistonTest()],
        test: { name: 'views' },
      },
      {
        root: './test/fixtures/models',
        plugins: [pistonTest()],
        test: { name: 'models' },
      },
      {
        root: './test/fixtures/routing',
        plugins: [pistonTest()],
        test: { name: 'routing' },
      },
      {
        root: './test/fixtures/params',
        plugins: [pistonTest()],
        test: { name: 'params' },
      },
      {
        root: './test/fixtures/errors',
        plugins: [pistonTest()],
        test: { name: 'errors' },
      },
      {
        root: './test/fixtures/forms',
        plugins: [pistonTest()],
        test: { name: 'forms' },
      },
      './test/fixtures/testing/vitest.config.ts',
    ],
  },
}
