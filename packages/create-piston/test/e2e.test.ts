import { execFile } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'

const execFileAsync = promisify(execFile)

const binPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'bin',
  'create-piston.js',
)

async function runChecked(
  command: string,
  args: readonly string[],
  cwd: string,
): Promise<{ stdout: string; stderr: string }> {
  try {
    return await execFileAsync(command, [...args], {
      cwd,
      env: { ...process.env, CI: 'true' },
      maxBuffer: 10 * 1024 * 1024,
    })
  } catch (cause) {
    if (
      cause instanceof Error &&
      'stdout' in cause &&
      typeof cause.stdout === 'string'
    ) {
      throw new Error(`${cause.message}\n${cause.stdout}`, { cause })
    }

    throw cause
  }
}

test('a new application passes its own scripts outside the workspace, also with a model', async () => {
  const scratchRoot = mkdtempSync(path.join(os.tmpdir(), 'create-piston-e2e-'))
  const appDir = path.join(scratchRoot, 'starter-app')

  try {
    const createResult = await runChecked(
      process.execPath,
      [binPath, 'starter-app', '--yes', '--eslint', '--pm', 'pnpm'],
      scratchRoot,
    )

    expect(createResult.stdout).toContain('Created starter-app.')
    expect(existsSync(path.join(appDir, '.git'))).toBe(true)

    expect(existsSync(path.join(appDir, 'app/jobs/application_job.ts'))).toBe(
      true,
    )

    expect(
      existsSync(path.join(appDir, 'app/objects/application_object.ts')),
    ).toBe(true)

    expect(existsSync(path.join(appDir, 'eslint.config.mjs'))).toBe(true)

    const cloudflareConfig = readFileSync(
      path.join(appDir, 'cloudflare.config.ts'),
      'utf8',
    )

    expect(cloudflareConfig).toContain("name: 'starter-app'")
    expect(cloudflareConfig).toContain('SECRET_KEY: bindings.secret()')

    const devVars = readFileSync(path.join(appDir, '.dev.vars'), 'utf8')
    const secretMatch = /^SECRET_KEY=([0-9a-f]{64})\n$/.exec(devVars)
    expect(secretMatch).not.toBeNull()
    const generatedSecret = secretMatch?.[1] ?? ''

    expect(createResult.stdout + createResult.stderr).not.toContain(
      generatedSecret,
    )

    if (process.platform !== 'win32') {
      expect(statSync(path.join(appDir, '.dev.vars')).mode & 0o777).toBe(0o600)
    }

    const devVarsExample = readFileSync(
      path.join(appDir, '.dev.vars.example'),
      'utf8',
    )

    expect(devVarsExample).toContain('openssl rand -hex 32')
    expect(devVarsExample).toContain('SECRET_KEY=')

    const run = (...args: readonly string[]) => runChecked('pnpm', args, appDir)

    // First, as in a fresh clone where nothing has been generated yet.
    await run('typecheck')
    const initialTest = await run('test')
    expect(initialTest.stderr).not.toContain('Tests cannot provide')
    await run('lint', '--max-warnings', '0')
    await run('build')
    expect((await run('routes')).stdout).toContain('HomeController#index')

    expect(
      (await runChecked('git', ['check-ignore', '.dev.vars'], appDir)).stdout,
    ).toBe('.dev.vars\n')

    await expect(
      execFileAsync('git', ['check-ignore', '.dev.vars.example'], {
        cwd: appDir,
      }),
    ).rejects.toThrow()

    await writeFile(
      path.join(appDir, 'test/secret_test.ts'),
      `import { env } from 'cloudflare:workers'
import { readSigned, signValue } from '@pistonjs/core/signing'
import { expect, expectTypeOf, test } from 'vitest'

test('SECRET_KEY is typed as string and signing works in tests', async () => {
  expectTypeOf<typeof env.SECRET_KEY>().toEqualTypeOf<string>()
  expect(env.SECRET_KEY.length).toBeGreaterThan(32)
  expect(env.SECRET_KEY).not.toBe(${JSON.stringify(generatedSecret)})

  const signed = await signValue(env, { purpose: 'token', value: 'hello' })
  expect(await readSigned(env, { purpose: 'token', signed })).toBe('hello')
})
`,
    )

    await run('typecheck')
    const secretTest = await run('test')
    expect(secretTest.stderr).not.toContain('Tests cannot provide')
    await run('lint', '--max-warnings', '0')

    await mkdir(path.join(appDir, 'lib'))

    await writeFile(
      path.join(appDir, 'application.d.ts'),
      'type AppLabel = string\n',
    )

    await writeFile(
      path.join(appDir, 'lib/settings.ts'),
      `export function settings(env: Cloudflare.Env): AppLabel {
  return env.LABEL
}
`,
    )

    await writeFile(
      path.join(appDir, 'config/routes.ts'),
      `export default routes((r) => {
  r.root(HomeController, 'index')
  r.get('/test-only', (c) => c.text(c.env.API_TOKEN))
})
`,
    )

    await writeFile(
      path.join(appDir, 'cloudflare.config.ts'),
      `import { bindings, defineWorker } from '@pistonjs/cli/config'

export default {
  worker: defineWorker({
    name: 'starter-app',
    env: {
      SECRET_KEY: bindings.secret(),
      LABEL: { type: 'text', value: 'public' },
      API_TOKEN: bindings.secret(),
      SETTINGS: bindings.json({ limit: 3 }),
      CACHE: bindings.kv(),
      RATE: bindings.rateLimit({ namespace: '123', simple: { limit: 1, period: 60 } }),
      OTHER_QUEUE: bindings.queue<{ delivered: boolean }>({ name: 'deliveries' }),
    },
  }),
}
`,
    )

    await writeFile(path.join(appDir, '.dev.vars'), 'API_TOKEN=dev-only\n')

    await writeFile(
      path.join(appDir, 'test/settings_test.ts'),
      `import { env } from 'cloudflare:workers'
import { expect, expectTypeOf, test } from 'vitest'
import app from '../config/routes.js'

test('the test Worker uses declared settings without dev secrets', async () => {
  expectTypeOf<typeof env.LABEL>().toEqualTypeOf<'public'>()
  expectTypeOf<typeof env.API_TOKEN>().toEqualTypeOf<string>()
  expectTypeOf<typeof env.SETTINGS.limit>().toEqualTypeOf<number>()
  expectTypeOf<typeof env.CACHE.get>().toBeFunction()
  expectTypeOf<typeof env.RATE.limit>().toBeFunction()
  expectTypeOf<typeof env.OTHER_QUEUE.send>().parameter(0).toEqualTypeOf<{ delivered: boolean }>()
  expectTypeOf<typeof env.DB.prepare>().toBeFunction()
  expectTypeOf<typeof env.BUCKET.put>().toBeFunction()
  expectTypeOf<typeof env.JOBS.send>().toBeFunction()
  expectTypeOf<typeof env.FAILED_JOBS.send>().toBeFunction()

  expect(env.LABEL).toBe('public')
  expect(env.SETTINGS).toEqual({ limit: 3 })
  expect(env.API_TOKEN).toBeUndefined()

  const response = await app.fetch(new Request('https://app.test/test-only'), {
    ...env,
    API_TOKEN: 'fake-token',
  })
  expect(await response.text()).toBe('fake-token')
})
`,
    )

    await run('typecheck')
    await run('test')
    await run('build')

    await run(
      'exec',
      'piston',
      'generate',
      'model',
      'Post',
      'title:string:required',
    )

    await run(
      'exec',
      'piston',
      'generate',
      'job',
      'FetchFeed',
      'feedId:integer:required',
      'url:string:max=500',
    )

    await run(
      'exec',
      'piston',
      'generate',
      'object',
      'LiveScores',
      'today',
      'refresh',
    )

    await writeFile(
      path.join(appDir, 'db/seeds.ts'),
      "await Post.create({ title: 'First post' })\n",
    )

    await run('db:migrate')
    await run('db:seed')
    await run('db:reset')
    await run('test')
    await run('typecheck')
    await run('lint', '--max-warnings', '0')
  } finally {
    rmSync(scratchRoot, { recursive: true, force: true })
  }
})
