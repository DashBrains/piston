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
import { type KVNamespace, type R2Bucket } from '@cloudflare/workers-types'
import ts from 'typescript'
import { afterEach, expect, expectTypeOf, test, vi } from 'vitest'
import { writeTypes } from '../src/autoload/index.js'
import {
  type ConfigBucketNames,
  type ConfigEnv,
  bindings,
  defineConfig,
  defineWorker,
} from '../src/config/index.js'
import { bin, fixtures, runPiston } from './support/models-fixture.js'

const pluginPath = path.join(import.meta.dirname, '../dist/vite/index.js')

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
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
      await once(child, 'close').catch(() => {})
    }
  }

  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function copyFixture(
  name: 'storage' | 'app',
  entries: readonly string[],
): string {
  const dir = mkdtempSync(path.join(fixtures, `copy-${name}-`))
  tempDirs.push(dir)

  const source = path.join(fixtures, name)

  for (const entry of entries) {
    cpSync(path.join(source, entry), path.join(dir, entry), {
      recursive: true,
    })
  }

  patchTsconfig(dir)

  return dir
}

function patchTsconfig(dir: string): void {
  const file = path.join(dir, 'tsconfig.json')

  const config = JSON.parse(readFileSync(file, 'utf8')) as {
    compilerOptions?: { paths?: Record<string, string[]> }
  }

  const cliConfigTypes = path.relative(
    dir,
    path.join(import.meta.dirname, '../dist/config/index.d.ts'),
  )

  const cliTestingTypes = path.relative(
    dir,
    path.join(import.meta.dirname, '../dist/testing/index.d.ts'),
  )

  config.compilerOptions = {
    ...config.compilerOptions,
    paths: {
      ...config.compilerOptions?.paths,
      '@pistonjs/cli/config': [cliConfigTypes],
      '@pistonjs/cli/testing': [cliTestingTypes],
    },
  }

  writeFileSync(file, JSON.stringify(config, null, 2))
}

function writeVitestConfig(dir: string): void {
  writeFileSync(
    path.join(dir, 'vitest.config.ts'),
    `import { pistonTest } from ${JSON.stringify(vitestPluginPath)}
export default {
  root: import.meta.dirname,
  plugins: [pistonTest()],
  resolve: {
    alias: {
      '@pistonjs/cli/testing': ${JSON.stringify(testingPath)},
    },
  },
}
`,
  )
}

function runTsc(dir: string) {
  const packages = path.join(import.meta.dirname, '..')

  const bins = [packages, path.join(packages, '../..')].map((folder) =>
    path.join(folder, 'node_modules/.bin'),
  )

  return spawnSync('tsc', ['--noEmit'], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      NO_COLOR: '1',
      PATH: [...bins, process.env.PATH].join(path.delimiter),
    },
    timeout: 25_000,
  })
}

async function startDevProcess(dir: string) {
  writeFileSync(
    path.join(dir, 'vite.config.ts'),
    `import { piston } from ${JSON.stringify(pluginPath)}\nexport default { plugins: [piston()] }\n`,
  )

  const child = spawn(
    process.execPath,
    [bin, 'dev', '--port', '0', '--host', '127.0.0.1'],
    {
      cwd: dir,
      env: { ...process.env, NO_COLOR: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  )

  runningProcesses.push(child)

  let out = ''
  let err = ''

  child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
    out += chunk
  })

  child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
    err += chunk
  })

  let url = ''

  await vi.waitFor(
    () => {
      if (child.exitCode !== null) {
        throw new Error(
          `piston dev exited early with ${child.exitCode}:\n${out}\n${err}`,
        )
      }

      const match = /Local:\s+(https?:\/\/[^\s]+)/.exec(out)

      if (!match?.[1]) throw new Error('Waiting for dev server URL.')

      url = match[1]
    },
    { timeout: 20_000, interval: 100 },
  )

  return {
    url,
    async stop(signal: NodeJS.Signals = 'SIGINT') {
      if (child.exitCode !== null) return child.exitCode

      child.kill(signal)
      const [code] = (await once(child, 'close')) as [number | null]

      return code
    },
  }
}

test('declared KV and R2 bindings stay local and reset before each test', async () => {
  const root = copyFixture('storage', [
    'app',
    'config',
    'db',
    'package.json',
    'tsconfig.json',
  ])

  writeVitestConfig(root)

  writeFileSync(
    path.join(root, 'cloudflare.config.ts'),
    `import { bindings, defineWorker } from ${JSON.stringify(configDistPath)}

export default {
  worker: defineWorker({
    name: 'storage-bindings-test',
    env: {
      BUCKET: bindings.r2({ name: 'remote-default-bucket', dev: { remote: true } }),
      BACKUPS: bindings.r2({ name: 'remote-backups-bucket', jurisdiction: 'eu', dev: { remote: true } }),
      ARCHIVES: bindings.r2({ name: 'remote-archives-bucket' }),
      CACHE: bindings.kv({ id: 'remote-kv-namespace-id', dev: { remote: true } }),
      SESSIONS: bindings.kv({ id: 'remote-sessions-id' }),
      LABEL: bindings.text('local-label'),
      SETTINGS: bindings.json({ retries: 2 }),
    },
  }),
}
`,
  )

  mkdirSync(path.join(root, 'test'), { recursive: true })

  writeFileSync(
    path.join(root, 'test/declared_bindings_test.ts'),
    `import { env } from 'cloudflare:workers'
import { expect, expectTypeOf, test } from 'vitest'

test('uses declared KV and R2 bindings locally without reaching remote resources', async () => {
  expectTypeOf<typeof env.CACHE>().toEqualTypeOf<KVNamespace>()
  expectTypeOf<typeof env.BACKUPS>().toEqualTypeOf<R2Bucket>()
  expectTypeOf(bucket()).toEqualTypeOf<R2Bucket>()
  expectTypeOf(bucket('BACKUPS')).toEqualTypeOf<R2Bucket>()
  expectTypeOf(bucket('ARCHIVES')).toEqualTypeOf<R2Bucket>()
  expectTypeOf(bucket('BUCKET')).toEqualTypeOf<R2Bucket>()

  expect(env.LABEL).toBe('local-label')
  expect(env.SETTINGS).toEqual({ retries: 2 })

  await env.CACHE.put('rate', '42')
  await env.SESSIONS.put('user:1', 'active')
  await bucket().put('shared.txt', 'from default')
  await bucket('BACKUPS').put('shared.txt', 'from backups')
  await bucket('ARCHIVES').put('shared.txt', 'from archives')

  expect(await env.CACHE.get('rate')).toBe('42')
  expect(await env.SESSIONS.get('user:1')).toBe('active')
  expect(await (await bucket().get('shared.txt'))?.text()).toBe('from default')
  expect(await (await bucket('BACKUPS').get('shared.txt'))?.text()).toBe('from backups')
  expect(await (await bucket('ARCHIVES').get('shared.txt'))?.text()).toBe('from archives')

  expect(await cached('greeting', '1 minute', () => 'first')).toBe('first')
  expect(await cached('greeting', '1 minute', () => 'second')).toBe('first')
  expect(await env.CACHE.get('greeting')).toBe('"first"')

  const call = bucket as (name?: string) => R2Bucket
  expect(() => call('MISSING')).toThrow(
    'This Worker has no R2 bucket named MISSING. Add MISSING: bindings.r2() to env in cloudflare.config.ts.',
  )
  expect(() => call('CACHE')).toThrow(
    'The Worker binding CACHE is not an R2 bucket. Declare it as CACHE: bindings.r2() in cloudflare.config.ts, or use another name.',
  )
  expect(() => call('DB')).toThrow(
    'The Worker binding DB is not an R2 bucket. Declare it as DB: bindings.r2() in cloudflare.config.ts, or use another name.',
  )
})

test('resets KV namespaces and extra R2 buckets before the next test', async () => {
  expect(await env.CACHE.get('rate')).toBeNull()
  expect((await env.CACHE.list()).keys).toEqual([])
  expect(await cached('greeting', '1 minute', () => 'second')).toBe('second')
  expect(await env.SESSIONS.get('user:1')).toBeNull()
  expect(await bucket().get('shared.txt')).toBeNull()
  expect(await bucket('BACKUPS').get('shared.txt')).toBeNull()
  expect((await bucket('BACKUPS').list()).objects).toEqual([])
  expect(await bucket('ARCHIVES').get('shared.txt')).toBeNull()
  expect((await bucket('ARCHIVES').list()).objects).toEqual([])
})
`,
  )

  const result = await runPiston(
    root,
    ['test', 'declared_bindings_test.ts'],
    45_000,
  )

  expect(result.status, result.stdout + result.stderr).toBe(0)
  expect(result.stdout).toContain('2 passed')

  const check = runTsc(root)
  expect(check.status, check.stdout + check.stderr).toBe(0)
})

test('bucket() types accept only declared R2 names with completion and reject wrong names', async () => {
  const root = copyFixture('storage', [
    'app',
    'config',
    'package.json',
    'tsconfig.json',
  ])

  writeFileSync(
    path.join(root, 'cloudflare.config.ts'),
    `import { bindings, defineWorker } from '@pistonjs/cli/config'

export default {
  worker: defineWorker({
    name: 'typed-buckets',
    env: {
      BACKUPS: bindings.r2(),
      ARCHIVES: bindings.r2({ name: 'prod-archives' }),
      CACHE: bindings.kv(),
      LABEL: bindings.text('v1'),
    },
  }),
}
`,
  )

  mkdirSync(path.join(root, 'test'), { recursive: true })

  const typeFile = path.join(root, 'test/bucket_types.ts')

  writeFileSync(
    typeFile,
    `import { bucket as importedBucket } from '@pistonjs/storage'

export function checkBucketTypes(): void {
  bucket()
  bucket('BACKUPS')
  bucket('ARCHIVES')
  importedBucket()
  importedBucket('BACKUPS')
  // @ts-expect-error BUCKET is not declared in cloudflare.config.ts.
  bucket('BUCKET')
  // @ts-expect-error CACHE is a KV namespace, not an R2 bucket.
  bucket('CACHE')
  // @ts-expect-error CACHE is rejected on explicit imports too.
  importedBucket('CACHE')
  // @ts-expect-error DB is a D1 database, not an R2 bucket.
  bucket('DB')
  // @ts-expect-error LABEL is a text binding, not an R2 bucket.
  bucket('LABEL')
  // @ts-expect-error UNKNOWN is not declared.
  bucket('UNKNOWN')
}
`,
  )

  await writeTypes(root)

  const names = readFileSync(path.join(root, '.piston/names.ts'), 'utf8')
  expect(names).toContain("declare module '@pistonjs/storage'")

  const check = runTsc(root)
  expect(check.status, check.stdout + check.stderr).toBe(0)

  // Verify TypeScript language service offers declared R2 bucket completions.
  const completionFile = path.join(root, 'test/completion_probe.ts')
  const probeSource = `export const b = bucket('')\n`
  writeFileSync(completionFile, probeSource)

  const parsed = ts.parseJsonConfigFileContent(
    ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile).config,
    ts.sys,
    root,
  )

  const files = new Set([...parsed.fileNames, completionFile])

  const service = ts.createLanguageService({
    getScriptFileNames: () => [...files],
    getScriptVersion: () => '1',
    getScriptSnapshot: (fileName) => {
      if (!ts.sys.fileExists(fileName)) return undefined

      return ts.ScriptSnapshot.fromString(ts.sys.readFile(fileName) ?? '')
    },
    getCurrentDirectory: () => root,
    getCompilationSettings: () => parsed.options,
    getDefaultLibFileName: (options) => ts.getDefaultLibFilePath(options),
    fileExists: ts.sys.fileExists,
    readFile: ts.sys.readFile,
    readDirectory: ts.sys.readDirectory,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
  })

  const offset = probeSource.indexOf("''") + 1

  const completions = service.getCompletionsAtPosition(
    completionFile,
    offset,
    undefined,
  )

  const labels = completions?.entries.map((entry) => entry.name).sort() ?? []
  expect(labels).toEqual(['ARCHIVES', 'BACKUPS'])

  // Verify an unguarded wrong bucket name fails compilation.
  writeFileSync(completionFile, `export const bad = bucket('WRONG')\n`)
  const badCheck = runTsc(root)
  expect(badCheck.status).not.toBe(0)
  expect(badCheck.stdout + badCheck.stderr).toContain('WRONG')
})

test('types stay valid without cloudflare.config.ts and when config has no R2 buckets', async () => {
  const root = copyFixture('storage', [
    'app',
    'config',
    'package.json',
    'tsconfig.json',
  ])

  mkdirSync(path.join(root, 'test'), { recursive: true })

  writeFileSync(
    path.join(root, 'test/no_config_types.ts'),
    `export function checkNoConfig(): void {
  bucket()
  // @ts-expect-error Without cloudflare.config.ts, bucket() accepts no argument.
  bucket('BACKUPS')
  // @ts-expect-error Without cloudflare.config.ts, bucket('BUCKET') is rejected.
  bucket('BUCKET')
}
`,
  )

  await writeTypes(root)

  const withoutConfig = readFileSync(
    path.join(root, '.piston/names.ts'),
    'utf8',
  )

  expect(withoutConfig).not.toContain('cloudflare.config')
  expect(withoutConfig).not.toContain('DeclaredBuckets')

  const checkWithout = runTsc(root)
  expect(checkWithout.status, checkWithout.stdout + checkWithout.stderr).toBe(0)

  // Now add a cloudflare.config.ts with KV only and no R2 bindings.
  writeFileSync(
    path.join(root, 'cloudflare.config.ts'),
    `import { bindings, defineWorker } from '@pistonjs/cli/config'

export default {
  worker: defineWorker({
    name: 'kv-only',
    env: {
      CACHE: bindings.kv(),
    },
  }),
}
`,
  )

  await writeTypes(root)

  const checkKvOnly = runTsc(root)
  expect(checkKvOnly.status, checkKvOnly.stdout + checkKvOnly.stderr).toBe(0)
})

test('apps without @pistonjs/storage keep valid types and receive KV and R2 bindings in tests', async () => {
  const root = copyFixture('app', [
    'app',
    'config',
    'package.json',
    'tsconfig.json',
  ])

  writeVitestConfig(root)

  writeFileSync(
    path.join(root, 'cloudflare.config.ts'),
    `import { bindings, defineWorker } from ${JSON.stringify(configDistPath)}

export default {
  worker: defineWorker({
    name: 'no-storage-pkg',
    env: {
      CACHE: bindings.kv({ id: 'remote-kv-id', dev: { remote: true } }),
      EXPORTS: bindings.r2({ name: 'remote-exports', dev: { remote: true } }),
    },
  }),
}
`,
  )

  mkdirSync(path.join(root, 'test'), { recursive: true })

  writeFileSync(
    path.join(root, 'test/bindings_test.ts'),
    `import { env } from 'cloudflare:workers'
import { expect, expectTypeOf, test } from 'vitest'

test('provides KV and R2 bindings in tests without @pistonjs/storage', async () => {
  expectTypeOf<typeof env.CACHE>().toEqualTypeOf<KVNamespace>()
  expectTypeOf<typeof env.EXPORTS>().toEqualTypeOf<R2Bucket>()

  await env.CACHE.put('k', 'v')
  await env.EXPORTS.put('file.txt', 'hello')

  expect(await env.CACHE.get('k')).toBe('v')
  expect(await (await env.EXPORTS.get('file.txt'))?.text()).toBe('hello')
})

test('empties KV and R2 bindings between tests without @pistonjs/storage', async () => {
  expect(await env.CACHE.get('k')).toBeNull()
  expect(await env.EXPORTS.get('file.txt')).toBeNull()
})
`,
  )

  await writeTypes(root)
  const names = readFileSync(path.join(root, '.piston/names.ts'), 'utf8')
  expect(names).not.toContain('@pistonjs/storage')
  expect(names).not.toContain('DeclaredBuckets')

  const check = runTsc(root)
  expect(check.status, check.stdout + check.stderr).toBe(0)

  const result = await runPiston(root, ['test', 'bindings_test.ts'], 45_000)
  expect(result.status, result.stdout + result.stderr).toBe(0)
  expect(result.stdout).toContain('2 passed')
})

test('piston dev serves a named R2 bucket alongside the default bucket', async () => {
  const root = copyFixture('storage', [
    'app',
    'config',
    'package.json',
    'tsconfig.json',
  ])

  writeFileSync(
    path.join(root, 'cloudflare.config.ts'),
    `import { bindings, defineWorker } from ${JSON.stringify(configDistPath)}

export default {
  worker: defineWorker({
    name: 'dev-named-bucket',
    env: {
      BACKUPS: bindings.r2({ name: 'prod-backups' }),
    },
  }),
}
`,
  )

  writeFileSync(
    path.join(root, 'app/controllers/backups_controller.ts'),
    `export class BackupsController extends ApplicationController {
  async show() {
    const key = this.c.req.param('key') ?? ''
    const object = await bucket('BACKUPS').get(key)

    if (object === null) return this.c.text('Not found', 404)

    return { key, body: await object.text() }
  }

  async update() {
    const key = this.c.req.param('key') ?? ''
    const { body } = await this.c.req.json<{ body: string }>()
    await bucket('BACKUPS').put(key, body)

    return { key, size: body.length }
  }
}
`,
  )

  writeFileSync(
    path.join(root, 'config/routes.ts'),
    `export default routes((r) => {
  r.get('/blobs/:key', BlobsController, 'show')
  r.put('/blobs/:key', BlobsController, 'update')
  r.get('/backups/:key', BackupsController, 'show')
  r.put('/backups/:key', BackupsController, 'update')
})
`,
  )

  const dev = await startDevProcess(root)

  try {
    const putDefault = await fetch(new URL('/blobs/item.txt', dev.url), {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ body: 'default data' }),
    })

    expect(putDefault.status).toBe(200)

    const putBackup = await fetch(new URL('/backups/item.txt', dev.url), {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ body: 'backup data' }),
    })

    expect(putBackup.status).toBe(200)

    const getDefault = await fetch(new URL('/blobs/item.txt', dev.url))

    expect(await getDefault.json()).toEqual({
      key: 'item.txt',
      body: 'default data',
    })

    const getBackup = await fetch(new URL('/backups/item.txt', dev.url))

    expect(await getBackup.json()).toEqual({
      key: 'item.txt',
      body: 'backup data',
    })
  } finally {
    await dev.stop()
  }
})

test('ConfigBucketNames handles functions, promises, conditional and empty configs', async () => {
  const staticConfig = {
    worker: defineWorker({
      name: 'app',
      env: {
        BACKUPS: bindings.r2(),
        CACHE: bindings.kv(),
        DISABLED: false as const,
        MAYBE: (Math.random() > 0.5 ? bindings.r2() : false) as
          ReturnType<typeof bindings.r2> | false,
      },
    }),
  }

  const asyncConfig = async () => staticConfig
  const noEnvConfig = { worker: defineWorker({ name: 'no-env' }) }

  expect((await asyncConfig()).worker.name).toBe('app')
  expect(noEnvConfig.worker.name).toBe('no-env')

  expectTypeOf<ConfigBucketNames<typeof staticConfig>>().toEqualTypeOf<
    'BACKUPS' | 'MAYBE'
  >()

  expectTypeOf<ConfigBucketNames<typeof asyncConfig>>().toEqualTypeOf<
    'BACKUPS' | 'MAYBE'
  >()

  expectTypeOf<ConfigBucketNames<typeof noEnvConfig>>().toEqualTypeOf<never>()
  expectTypeOf<ConfigBucketNames<Record<never, never>>>().toEqualTypeOf<never>()

  const modeConfig = defineConfig(({ mode }) => ({
    worker: defineWorker({
      name: 'blog',
      env: {
        STAGE: bindings.text(mode === 'staging' ? 'staging' : 'production'),
        BACKUPS: bindings.r2({
          name: mode === 'staging' ? 'blog-staging-backups' : 'blog-backups',
        }),
        STAGING_CACHE: mode === 'staging' ? bindings.kv() : false,
      },
    }),
  }))

  expect(modeConfig({ mode: 'staging', isPreview: false }).worker.name).toBe(
    'blog',
  )

  expectTypeOf<keyof ConfigEnv<typeof modeConfig>>().toEqualTypeOf<
    'STAGE' | 'BACKUPS' | 'STAGING_CACHE'
  >()

  expectTypeOf<ConfigEnv<typeof modeConfig>['STAGE']>().toEqualTypeOf<
    'staging' | 'production'
  >()

  expectTypeOf<
    ConfigEnv<typeof modeConfig>['BACKUPS']
  >().toEqualTypeOf<R2Bucket>()

  expectTypeOf<ConfigEnv<typeof modeConfig>['STAGING_CACHE']>().toEqualTypeOf<
    KVNamespace | undefined
  >()

  expectTypeOf<
    ConfigBucketNames<typeof modeConfig>
  >().toEqualTypeOf<'BACKUPS'>()
})
