import { execFile } from 'node:child_process'
import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { createBuilder, createServer } from 'vite'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { piston } from '../../dist/vite/index.js'
import { copyModelsFixture, runPiston } from '../support/models-fixture.js'

const exec = promisify(execFile)
const cli = path.resolve(import.meta.dirname, '../..')
const modelFile = 'app/models/cached_value.ts'
const testFile = 'test/models/cached_value_test.ts'
const migrationDir = 'db/migrate'
const storage = '@pistonjs/storage'
const database = '@pistonjs/database'

let root: string
let manifest: { dependencies: Record<string, string> }

function write(file: string, contents: string): void {
  writeFileSync(path.join(root, file), contents)
}

function read(file: string): string {
  return readFileSync(path.join(root, file), 'utf8')
}

function saveManifest(): void {
  write('package.json', JSON.stringify(manifest))
}

function viteSettings() {
  return {
    root,
    configFile: false as const,
    logLevel: 'silent' as const,
    plugins: [piston()],
  }
}

beforeEach(() => {
  root = copyModelsFixture()
  manifest = JSON.parse(read('package.json')) as typeof manifest
  manifest.dependencies[storage] = 'workspace:*'
  saveManifest()
})

afterEach(() => {
  rmSync(root, { recursive: true })
})

test.each([storage, database])(
  'generate cache requires %s',
  async (missing) => {
    delete manifest.dependencies[missing]
    saveManifest()

    const result = await runPiston(root, ['generate', 'cache'])

    expect(result.status).toBe(1)
    expect(result.stderr).toContain(`package.json lists ${missing}`)
    expect(existsSync(path.join(root, modelFile))).toBe(false)
    expect(existsSync(path.join(root, testFile))).toBe(false)
    expect(existsSync(path.join(root, migrationDir))).toBe(false)
  },
)

test('generates a model, migration and cache test that run in workerd', async () => {
  const preview = await runPiston(root, ['g', 'cache', '--dry-run'])
  expect(preview).toMatchObject({ status: 0, stderr: '' })
  expect(preview.stdout).toContain(testFile)
  expect(existsSync(path.join(root, modelFile))).toBe(false)

  const generated = await runPiston(root, ['generate', 'cache'])
  expect(generated).toMatchObject({ status: 0, stderr: '' })
  expect(generated.stdout).toContain('Run piston db migrate')

  expect(read(modelFile)).toContain(
    'class CachedValue extends ApplicationModel',
  )

  expect(read(testFile)).toContain("cached('example'")

  const migrations = readdirSync(path.join(root, migrationDir))
  expect(migrations).toHaveLength(1)

  const sql = read(path.join(migrationDir, migrations[0] ?? ''))
  expect(sql).toContain('CREATE TABLE `cached_values`')
  expect(sql).toContain('`expires_at` integer NOT NULL')
  expect(sql).toContain('CREATE UNIQUE INDEX `cached_values_key_unique`')
  expect(sql).not.toContain('INDEX `cached_values_expires_at')

  const second = await runPiston(root, ['g', 'cache'])
  expect(second).toMatchObject({ status: 0, stderr: '' })
  expect(readdirSync(path.join(root, migrationDir))).toEqual(migrations)

  const migrate = await runPiston(root, ['db', 'migrate'])
  expect(migrate.status, migrate.stderr).toBe(0)

  write(
    testFile,
    `${read(testFile)}
test('each application test starts with an empty cache', async () => {
  expect(await CachedValue.count()).toBe(0)
  expect(await cached('example', '1 minute', () => 'new')).toBe('new')
  expect(await CachedValue.count()).toBe(1)
})
`,
  )

  write(
    'vitest.config.ts',
    `import { pistonTest } from ${JSON.stringify(path.join(cli, 'dist/vitest/index.js'))}

export default { plugins: [pistonTest()] }
`,
  )

  const tested = await runPiston(root, ['test', testFile], 40_000)
  expect(tested.status, tested.stderr + tested.stdout).toBe(0)
  expect(tested.stdout).toMatch(/Tests\s+2 passed/)

  await exec(
    process.execPath,
    [path.join(cli, 'node_modules/typescript/bin/tsc'), '--noEmit', '-p', root],
    { cwd: root, timeout: 20_000 },
  )

  write(
    'config/routes.ts',
    `export default routes((r) => {
  r.get('/cached', async (c) => c.text(await cached('value', '1 minute', async () => 'stored')))
})
`,
  )

  const builder = await createBuilder(viteSettings())
  await builder.buildApp()
}, 90_000)

test.each(['build', 'dev'] as const)(
  '%s rejects CACHE declared with another binding type',
  async (mode) => {
    write(
      'cloudflare.config.ts',
      `export default {
  worker: {
    name: 'bad-cache-binding',
    compatibilityDate: '2026-12-16',
    env: { CACHE: { type: 'r2' } },
  },
}
`,
    )

    const start = mode === 'build' ? createBuilder : createServer

    await expect(start(viteSettings())).rejects.toThrow(
      'The Worker binding CACHE must be a Workers KV namespace.',
    )
  },
)
