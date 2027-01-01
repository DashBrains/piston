import { pistonTest } from './dist/vitest/index.js'

const devServerTests = [
  'test/application.test.ts',
  'test/db-reset.test.ts',
  'test/dev-command.test.ts',
  'test/errors-application.test.ts',
  'test/jobs-application.test.ts',
  'test/local-database.test.ts',
  'test/model-application.test.ts',
  'test/objects-application.test.ts',
  'test/object-migration-queue.test.ts',
  'test/object-registry.test.ts',
  'test/storage-application.test.ts',
  'test/storage-bindings.test.ts',
  'test/views-application.test.ts',
]

export default {
  test: {
    projects: [
      {
        test: {
          name: 'tools',
          include: [
            'test/*.test.ts',
            'test/generators/*.test.ts',
            'test/deploy/*.test.ts',
          ],
          exclude: devServerTests,
          // One test can build an application and run ten commands, which takes
          // about 60 seconds on a slow CI machine.
          testTimeout: 120_000,
        },
      },
      {
        test: {
          name: 'dev-server',
          include: devServerTests,
          // Two dev servers that start together can pick the same inspector port.
          fileParallelism: false,
          testTimeout: 60_000,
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
      './test/fixtures/jobs/vitest.config.ts',
      './test/fixtures/objects/vitest.config.ts',
      './test/fixtures/channels/vitest.config.ts',
      './test/fixtures/storage/vitest.config.ts',
      './test/fixtures/testing/vitest.config.ts',
    ],
  },
}
