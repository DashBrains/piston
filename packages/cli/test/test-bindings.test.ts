import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import {
  formatUnsupportedBindings,
  readTestBindings,
  testSecretKey,
} from '../src/vitest/bindings.js'
import { bin, fixtures, runPiston } from './support/models-fixture.js'

const vitestPluginPath = path.join(
  import.meta.dirname,
  '../dist/vitest/index.js',
)

const testingPath = path.join(import.meta.dirname, '../dist/testing/index.js')
const configDistPath = path.join(import.meta.dirname, '../dist/config/index.js')

const tempDirs: string[] = []
const runningProcesses: ChildProcess[] = []

afterEach(async () => {
  for (const child of runningProcesses.splice(0)) {
    await stopProcess(child)
  }

  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

async function stopProcess(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return

  child.kill('SIGTERM')

  try {
    await once(child, 'close', { signal: AbortSignal.timeout(5_000) })
  } catch {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
      await once(child, 'close').catch(() => {})
    }
  }
}

function copyStorageFixture(): string {
  const dir = mkdtempSync(path.join(fixtures, 'copy-test-bindings-'))
  tempDirs.push(dir)

  const source = path.join(fixtures, 'storage')

  for (const entry of [
    'app',
    'config',
    'db',
    'package.json',
    'tsconfig.json',
  ]) {
    cpSync(path.join(source, entry), path.join(dir, entry), {
      recursive: true,
    })
  }

  writeFileSync(
    path.join(dir, 'vitest.config.ts'),
    `import { pistonTest } from ${JSON.stringify(vitestPluginPath)}
export default {
  root: import.meta.dirname,
  plugins: [pistonTest()],
  // Under a coding agent, Vitest's default reporter hides console output.
  test: { reporters: ['default'] },
  resolve: {
    alias: {
      '@pistonjs/cli/testing': ${JSON.stringify(testingPath)},
    },
  },
}
`,
  )

  mkdirSync(path.join(dir, 'test'), { recursive: true })

  return dir
}

function writeCloudflareConfig(root: string, envBody: string): void {
  writeFileSync(
    path.join(root, 'cloudflare.config.ts'),
    `import { bindings, defineWorker } from ${JSON.stringify(configDistPath)}

export default {
  worker: defineWorker({
    name: 'test-bindings-app',
    env: {
${envBody}
    },
  }),
}
`,
  )
}

test.each([
  {
    name: 'BUCKET as KV',
    env: '      BUCKET: bindings.kv(),',
    features: { database: true, jobs: false, failedJobs: false, storage: true },
    expected: 'The Worker binding BUCKET must be an R2 bucket.',
  },
  {
    name: 'DB as R2',
    env: '      DB: bindings.r2(),',
    features: { database: true, jobs: false, failedJobs: false, storage: true },
    expected: 'The Worker binding DB must be a D1 database.',
  },
  {
    name: 'JOBS as R2',
    env: '      JOBS: bindings.r2(),',
    features: { database: true, jobs: true, failedJobs: false, storage: false },
    expected: 'The Worker binding JOBS must be a queue.',
  },
  {
    name: 'FAILED_JOBS as KV',
    env: '      FAILED_JOBS: bindings.kv(),',
    features: { database: true, jobs: true, failedJobs: false, storage: false },
    expected: 'The Worker binding FAILED_JOBS must be a queue.',
  },
  {
    name: 'CACHE as R2',
    env: '      CACHE: bindings.r2(),',
    features: { database: true, jobs: false, failedJobs: false, storage: true },
    expected: 'The Worker binding CACHE must be a Workers KV namespace.',
  },
  {
    name: 'JOBS and FAILED_JOBS sharing a queue name',
    env: [
      "      JOBS: bindings.queue({ name: 'shared' }),",
      "      FAILED_JOBS: bindings.queue({ name: 'shared' }),",
    ].join('\n'),
    features: { database: true, jobs: true, failedJobs: false, storage: false },
    expected:
      'The Worker bindings JOBS and FAILED_JOBS must use different queues. Both use shared.',
  },
])(
  'readTestBindings fails with the build message for $name',
  async ({ env, features, expected }) => {
    const dir = mkdtempSync(path.join(fixtures, 'copy-test-bindings-'))
    tempDirs.push(dir)
    writeCloudflareConfig(dir, env)

    await expect(readTestBindings(dir, 'test', features)).rejects.toThrow(
      expected,
    )
  },
)

test('readTestBindings skips package checks for packages that are not installed', async () => {
  const dir = mkdtempSync(path.join(fixtures, 'copy-test-bindings-'))
  tempDirs.push(dir)

  writeCloudflareConfig(
    dir,
    [
      '      BUCKET: bindings.kv(),',
      '      DB: bindings.r2(),',
      '      JOBS: bindings.r2(),',
      '      CACHE: bindings.r2(),',
    ].join('\n'),
  )

  const result = await readTestBindings(dir, 'test', {
    database: false,
    jobs: false,
    failedJobs: false,
    storage: false,
  })

  expect(result).toMatchObject({
    kvNamespaces: { BUCKET: 'BUCKET' },
    r2Buckets: { DB: 'DB', JOBS: 'JOBS', CACHE: 'CACHE' },
    unsupported: [],
  })
})

test('readTestBindings skips SECRET_KEY and SECRET_KEY_PREVIOUS secrets and keeps text overrides', async () => {
  const dir = mkdtempSync(path.join(fixtures, 'copy-test-bindings-'))
  tempDirs.push(dir)

  writeCloudflareConfig(
    dir,
    [
      '      SECRET_KEY: bindings.secret(),',
      '      SECRET_KEY_PREVIOUS: bindings.secret(),',
      '      STRIPE_KEY: bindings.secret(),',
    ].join('\n'),
  )

  const withSecrets = await readTestBindings(dir, 'test', {
    database: false,
    jobs: false,
    failedJobs: false,
    storage: false,
  })

  expect(withSecrets).toMatchObject({
    bindings: undefined,
    unsupported: [{ name: 'STRIPE_KEY', type: 'secret' }],
  })

  writeCloudflareConfig(
    dir,
    "      SECRET_KEY: bindings.text('custom-test-secret-with-more-than-32-chars'),",
  )

  const withText = await readTestBindings(dir, 'test', {
    database: false,
    jobs: false,
    failedJobs: false,
    storage: false,
  })

  expect(withText).toMatchObject({
    bindings: { SECRET_KEY: 'custom-test-secret-with-more-than-32-chars' },
    unsupported: [],
  })
})

test('readTestBindings reads rateLimit bindings with their namespace and simple config', async () => {
  const dir = mkdtempSync(path.join(fixtures, 'copy-test-bindings-'))
  tempDirs.push(dir)

  writeCloudflareConfig(
    dir,
    [
      "      SIGN_IN_LIMIT: bindings.rateLimit({ namespace: '1001', simple: { limit: 10, period: 60 } }),",
      "      API_LIMIT: bindings.rateLimit({ namespace: '1002', simple: { limit: 2, period: 10 }, scope: 'global' }),",
    ].join('\n'),
  )

  const result = await readTestBindings(dir, 'test', {
    database: false,
    jobs: false,
    failedJobs: false,
    storage: false,
  })

  expect(result).toMatchObject({
    ratelimits: {
      SIGN_IN_LIMIT: {
        namespace_id: '1001',
        simple: { limit: 10, period: 60 },
      },
      API_LIMIT: {
        namespace_id: '1002',
        simple: { limit: 2, period: 10 },
      },
    },
    unsupported: [],
  })
})

test('pistonTest provides rate limiters to controllers and objects, isolates namespaces, resets between tests and retries, and types c.env', async () => {
  const root = copyStorageFixture()

  const tsconfigPath = path.join(root, 'tsconfig.json')

  const tsconfig = JSON.parse(readFileSync(tsconfigPath, 'utf8')) as {
    compilerOptions: { paths: Record<string, string[]> }
  }

  tsconfig.compilerOptions.paths['@pistonjs/cli/config'] = [
    '../../../dist/config/index.d.ts',
  ]

  writeFileSync(tsconfigPath, JSON.stringify(tsconfig, null, 2))

  writeCloudflareConfig(
    root,
    [
      "      PRIMARY_LIMIT: bindings.rateLimit({ namespace: '2001', simple: { limit: 2, period: 60 } }),",
      "      SHARED_LIMIT: bindings.rateLimit({ namespace: '2001', simple: { limit: 2, period: 60 } }),",
      "      OTHER_LIMIT: bindings.rateLimit({ namespace: '2002', simple: { limit: 2, period: 60 } }),",
    ].join('\n'),
  )

  writeFileSync(
    path.join(root, 'app/controllers/limits_controller.ts'),
    `export class LimitsController extends ApplicationController {
  async check() {
    const key = this.c.req.query('key') ?? 'visitor'
    const which = this.c.req.query('which') ?? 'primary'

    const limiter: RateLimit =
      which === 'shared'
        ? this.c.env.SHARED_LIMIT
        : which === 'other'
          ? this.c.env.OTHER_LIMIT
          : this.c.env.PRIMARY_LIMIT

    const { success } = await limiter.limit({ key })

    return this.json({ success }, success ? 200 : 429)
  }
}
`,
  )

  writeFileSync(
    path.join(root, 'app/objects/rate_limited_room.ts'),
    `export class RateLimitedRoom extends ApplicationObject {
  async attempt(key: string): Promise<boolean> {
    const { success } = await this.env.PRIMARY_LIMIT.limit({ key })

    return success
  }
}
`,
  )

  writeFileSync(
    path.join(root, 'config/routes.ts'),
    `export default routes((r) => {
  r.get('/limit', LimitsController, 'check')
})
`,
  )

  writeFileSync(
    path.join(root, 'test/rate_limit_test.ts'),
    `import { expect, test } from 'vitest'

async function hit(which: string, key = 'alice'): Promise<boolean> {
  const response = await request.get('/limit', { which, key })
  const body = (await response.json()) as { success: boolean }

  expect(response.status).toBe(body.success ? 200 : 429)

  return body.success
}

test('enforces the limit, separates namespaces, shares one namespace, and works inside a Durable Object', async () => {
  // Primary limiter allows 2 calls then refuses the 3rd.
  expect(await hit('primary')).toBe(true)
  expect(await hit('primary')).toBe(true)
  expect(await hit('primary')).toBe(false)

  // A limiter with the same namespace shares the counter.
  expect(await hit('shared')).toBe(false)

  // A limiter with a different namespace counts apart.
  expect(await hit('other')).toBe(true)
  expect(await hit('other')).toBe(true)
  expect(await hit('other')).toBe(false)

  // A Durable Object can call the same rate limiter binding.
  const room = RateLimitedRoom.named('lobby')
  expect(await room.attempt('room-key')).toBe(true)
  expect(await room.attempt('room-key')).toBe(true)
  expect(await room.attempt('room-key')).toBe(false)
})

test('starts at zero in the next test', async () => {
  expect(await hit('primary')).toBe(true)
  expect(await hit('other')).toBe(true)
  expect(await RateLimitedRoom.named('lobby').attempt('room-key')).toBe(true)
})

let attempts = 0

test('starts at zero in a retry', { retry: 1 }, async () => {
  expect(await hit('primary', 'retry-key')).toBe(true)
  expect(await hit('primary', 'retry-key')).toBe(true)
  expect(await hit('primary', 'retry-key')).toBe(false)

  attempts += 1
  expect(attempts).toBe(2)
})
`,
  )

  const testResult = await runPiston(
    root,
    ['test', 'rate_limit_test.ts'],
    60_000,
  )

  expect(testResult.status, testResult.stdout + testResult.stderr).toBe(0)
  expect(testResult.stdout).toContain('3 passed')
  expect(testResult.stderr).not.toContain('Tests cannot provide')

  const tsc = spawnSync(
    process.execPath,
    [
      path.join(import.meta.dirname, '../node_modules/typescript/bin/tsc'),
      '--noEmit',
      '-p',
      root,
    ],
    { encoding: 'utf8' },
  )

  expect(tsc.status, tsc.stdout + tsc.stderr).toBe(0)
}, 60_000)

test('pistonTest provides a fixed SECRET_KEY without config, skips secret warnings and lets a text binding win', async () => {
  const root = copyStorageFixture()

  writeFileSync(
    path.join(root, 'test/secret_test.ts'),
    `import { env } from 'cloudflare:workers'
import { readSigned, signValue } from '@pistonjs/core/signing'
import { expect, test } from 'vitest'

test('provides SECRET_KEY for signing', async () => {
  const bindingsMap = env as Record<string, unknown>
  expect(typeof bindingsMap.SECRET_KEY).toBe('string')
  expect((bindingsMap.SECRET_KEY as string).length).toBeGreaterThan(32)
  expect(bindingsMap.SECRET_KEY).toBe(${JSON.stringify(testSecretKey)})
  expect(bindingsMap.SECRET_KEY_PREVIOUS).toBeUndefined()

  const signed = await signValue(env, { purpose: 'token', value: 'signed-in-test' })
  expect(await readSigned(env, { purpose: 'token', signed })).toBe('signed-in-test')
})
`,
  )

  // Works without cloudflare.config.ts.
  const withoutConfig = await runPiston(
    root,
    ['test', 'secret_test.ts'],
    45_000,
  )

  expect(
    withoutConfig.status,
    withoutConfig.stdout + withoutConfig.stderr,
  ).toBe(0)

  expect(withoutConfig.stderr).not.toContain('Tests cannot provide')

  // Works with SECRET_KEY and SECRET_KEY_PREVIOUS secrets and ignores .dev.vars.
  writeFileSync(
    path.join(root, '.dev.vars'),
    'SECRET_KEY=dev-vars-value-that-tests-must-never-load-123456\n',
  )

  writeCloudflareConfig(
    root,
    [
      '      SECRET_KEY: bindings.secret(),',
      '      SECRET_KEY_PREVIOUS: bindings.secret(),',
    ].join('\n'),
  )

  const withSecrets = await runPiston(root, ['test', 'secret_test.ts'], 45_000)
  expect(withSecrets.status, withSecrets.stdout + withSecrets.stderr).toBe(0)
  expect(withSecrets.stderr).not.toContain('Tests cannot provide')

  // A text binding with the same name overrides the default test secret.
  const customSecret = 'custom-app-test-secret-with-more-than-32-chars'

  writeCloudflareConfig(
    root,
    `      SECRET_KEY: bindings.text(${JSON.stringify(customSecret)}),`,
  )

  writeFileSync(
    path.join(root, 'test/secret_override_test.ts'),
    `import { env } from 'cloudflare:workers'
import { expect, test } from 'vitest'

test('text SECRET_KEY overrides the default test secret', () => {
  expect((env as Record<string, unknown>).SECRET_KEY).toBe(${JSON.stringify(customSecret)})
})
`,
  )

  const withText = await runPiston(
    root,
    ['test', 'secret_override_test.ts'],
    45_000,
  )

  expect(withText.status, withText.stdout + withText.stderr).toBe(0)
  expect(withText.stderr).not.toContain('Tests cannot provide')
})

test('pistonTest fails with the build error when a reserved binding has the wrong type', async () => {
  const root = copyStorageFixture()
  writeCloudflareConfig(root, '      BUCKET: bindings.kv(),')

  writeFileSync(
    path.join(root, 'test/smoke_test.ts'),
    `import { expect, test } from 'vitest'
test('smoke', () => {
  expect(true).toBe(true)
})
`,
  )

  const result = await runPiston(root, ['test', 'smoke_test.ts'], 45_000)

  expect(result.status).not.toBe(0)

  expect(result.stdout + result.stderr).toContain(
    'The Worker binding BUCKET must be an R2 bucket.',
  )
})

test('pistonTest names every unsupported binding once when Vitest starts', async () => {
  const root = copyStorageFixture()

  writeCloudflareConfig(
    root,
    [
      '      DB: bindings.d1(),',
      '      BUCKET: bindings.r2(),',
      '      CACHE: bindings.kv(),',
      '      BACKUPS: bindings.r2(),',
      "      LABEL: bindings.text('ok'),",
      '      STRIPE_KEY: bindings.secret(),',
      "      AUTH: bindings.worker({ worker: 'auth' }),",
      '      EXTRA_DB: bindings.d1(),',
    ].join('\n'),
  )

  writeFileSync(
    path.join(root, 'test/first_test.ts'),
    `import { env } from 'cloudflare:workers'
import { expect, test } from 'vitest'
test('first file sees supported bindings and undefined unsupported ones', () => {
  expect(env.LABEL).toBe('ok')
  expect(env.STRIPE_KEY).toBeUndefined()
  expect(env.AUTH).toBeUndefined()
  expect(env.EXTRA_DB).toBeUndefined()
})
`,
  )

  writeFileSync(
    path.join(root, 'test/second_test.ts'),
    `import { expect, test } from 'vitest'
test('second file passes without duplicating the startup warning', () => {
  expect(1 + 1).toBe(2)
})
`,
  )

  const result = await runPiston(root, ['test'], 45_000)
  expect(result.status, result.stdout + result.stderr).toBe(0)
  expect(result.stdout).toContain('2 passed')

  const expectedLine = formatUnsupportedBindings([
    { name: 'STRIPE_KEY', type: 'secret' },
    { name: 'AUTH', type: 'worker' },
    { name: 'EXTRA_DB', type: 'd1' },
  ])

  const occurrences = result.stderr.split(expectedLine).length - 1
  expect(occurrences, result.stderr).toBe(1)

  expect(expectedLine).toBe(
    'Tests cannot provide these bindings from cloudflare.config.ts, so they are undefined: STRIPE_KEY (secret), AUTH (worker), EXTRA_DB (d1).',
  )

  expect(
    formatUnsupportedBindings([{ name: 'STRIPE_KEY', type: 'secret' }]),
  ).toBe(
    'Tests cannot provide this binding from cloudflare.config.ts, so it is undefined: STRIPE_KEY (secret).',
  )

  // With only supported and reserved bindings, no warning is printed.
  writeCloudflareConfig(
    root,
    [
      '      DB: bindings.d1(),',
      '      BUCKET: bindings.r2(),',
      '      CACHE: bindings.kv(),',
      '      BACKUPS: bindings.r2(),',
      "      LABEL: bindings.text('ok'),",
    ].join('\n'),
  )

  const clean = await runPiston(root, ['test', 'second_test.ts'], 45_000)
  expect(clean.status, clean.stdout + clean.stderr).toBe(0)
  expect(clean.stderr).not.toContain('Tests cannot provide')
})

test('watch mode restarts for cloudflare.config.ts and its imports, and survives a mistake in them', async () => {
  const root = copyStorageFixture()
  const importedFile = path.join(root, 'config/extra_bindings.ts')
  const configFile = path.join(root, 'cloudflare.config.ts')

  writeFileSync(
    importedFile,
    `import { bindings } from ${JSON.stringify(configDistPath)}

export const extraBindings = {
  FROM_IMPORT: bindings.text('before-import'),
}
`,
  )

  writeFileSync(
    configFile,
    `import { bindings, defineWorker } from ${JSON.stringify(configDistPath)}
import { extraBindings } from './config/extra_bindings.ts'

export default {
  worker: defineWorker({
    name: 'watch-bindings-test',
    env: {
      ...extraBindings,
      STAGE: bindings.text('initial'),
    },
  }),
}
`,
  )

  writeFileSync(
    path.join(root, 'test/watch_bindings_test.ts'),
    `import { env } from 'cloudflare:workers'
import { test } from 'vitest'

test('reports current bindings', async () => {
  const bindingsMap = env as Record<string, unknown>
  const extraBucket = bindingsMap.EXTRA_BUCKET as R2Bucket | undefined
  let bucketValue = 'none'

  if (extraBucket !== undefined) {
    await extraBucket.put('key', 'from-new-bucket')
    bucketValue = (await (await extraBucket.get('key'))?.text()) ?? 'missing'
  }

  console.log(
    'BINDINGS=' +
      JSON.stringify({
        stage: bindingsMap.STAGE,
        fromImport: bindingsMap.FROM_IMPORT,
        bucketValue,
      }),
  )
})
`,
  )

  const child = spawn(
    process.execPath,
    [bin, 'test', '--watch', 'watch_bindings_test.ts'],
    {
      cwd: root,
      env: { ...process.env, CI: '', NO_COLOR: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )

  runningProcesses.push(child)

  let stdout = ''
  let stderr = ''

  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    stdout += chunk
  })

  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    stderr += chunk
  })

  async function waitForOutput(
    expected: string,
    fromIndex: number,
  ): Promise<number> {
    await vi.waitFor(
      () => {
        if (child.exitCode !== null) {
          throw new Error(
            `piston test --watch exited early with ${child.exitCode}:\n${stdout}\n${stderr}`,
          )
        }

        if (!stdout.slice(fromIndex).includes(expected)) {
          throw new Error(
            `Waiting for ${expected}.\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`,
          )
        }
      },
      { timeout: 25_000, interval: 100 },
    )

    return stdout.length
  }

  try {
    await waitForOutput(
      'BINDINGS={"stage":"initial","fromImport":"before-import","bucketValue":"none"}',
      0,
    )

    const afterFirst = await waitForOutput('Waiting for file changes', 0)

    writeFileSync(
      configFile,
      `import { bindings, defineWorker } from ${JSON.stringify(configDistPath)}
import { extraBindings } from './config/extra_bindings.ts'

export default {
  worker: defineWorker({
    name: 'watch-bindings-test',
    env: {
      ...extraBindings,
      STAGE: bindings.text('updated'),
      EXTRA_BUCKET: bindings.r2(),
    },
  }),
}
`,
    )

    await waitForOutput(
      'BINDINGS={"stage":"updated","fromImport":"before-import","bucketValue":"from-new-bucket"}',
      afterFirst,
    )

    const afterConfigEdit = await waitForOutput(
      'Waiting for file changes',
      afterFirst,
    )

    // A mistake keeps the session open, and the next edit corrects it.
    writeFileSync(importedFile, 'export const extraBindings = {')

    await vi.waitFor(() => expect(stderr).toContain('extra_bindings.ts'), {
      timeout: 25_000,
      interval: 100,
    })

    expect(child.exitCode).toBeNull()

    writeFileSync(
      importedFile,
      `import { bindings } from ${JSON.stringify(configDistPath)}

export const extraBindings = {
  FROM_IMPORT: bindings.text('after-import'),
}
`,
    )

    await waitForOutput(
      'BINDINGS={"stage":"updated","fromImport":"after-import","bucketValue":"from-new-bucket"}',
      afterConfigEdit,
    )
  } finally {
    await stopProcess(child)
  }
}, 60_000)
