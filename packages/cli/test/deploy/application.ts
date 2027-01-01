import { spawn } from 'node:child_process'
import { once } from 'node:events'
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { text } from 'node:stream/consumers'
import { stripVTControlCharacters } from 'node:util'
import { bin, fixtures } from '../support/models-fixture.js'

interface Call {
  readonly args: string[]
  readonly account?: string
}

interface LiveVersion {
  readonly id: string
  readonly bindings: {
    readonly type: string
    readonly name: string
    readonly [key: string]: unknown
  }[]
  readonly exports?: Record<string, unknown>
}

interface AccountState {
  calls: Call[]
  accounts: { name: string; id: string }[]
  live?: LiveVersion | undefined
  workers?: Record<string, LiveVersion>
  d1: { name: string; uuid: string; jurisdiction?: string }[]
  r2: { name: string }[]
  kv: { title: string; id: string }[]
  queues: {
    queue_name: string
    queue_id: string
    consumers?: { script_name: string }[]
  }[]
  registeredObjects?:
    | {
        id: number
        uuid: string
        object_class: string
        state: string
      }[]
    | undefined
  sentBatches?: { queue: string; messages: unknown[] }[]
  secrets: string[]
  workerSecrets?: Record<string, string[]>
  applied?: string[]
  appliedByDatabase?: Record<string, string[]>
  failedJobs?: Record<string, unknown>[]
  failedJobsByDatabase?: Record<string, Record<string, unknown>[]>
  missingFailedJobsTable?: boolean
  jobsFailAgain?: boolean
  pushFailure?: string | undefined
  deleteFailure?: number
  signedOut?: boolean
  split?: boolean
  invalidDeployment?: boolean
  createFailure?: boolean
  migrationFailure?: string
  publishFailure?: 'before' | 'after' | 'declined'
  published?: unknown
}

interface RunOptions {
  readonly args?: readonly string[]
  readonly env?: NodeJS.ProcessEnv
  readonly answers?: Readonly<Record<string, string>>
}

export const version = { id: 'old-version', bindings: [] }
export const account = {
  name: 'Example account',
  id: '00000000000000000000000000000000',
}
export const otherAccount = {
  name: 'Second account',
  id: '11111111111111111111111111111111',
}
export const database = {
  name: 'blog-db',
  uuid: 'aaaaaaaa-0000-4000-8000-000000000001',
}
export const firstMigration = '20270101000000_create_posts.sql'
export const nextMigration = '20270101000001_update_posts.sql'

export const workersList = [
  'workers',
  'deployments',
  'list',
  '--worker',
  'blog',
]
export const getVersion = [
  'workers',
  'versions',
  'get',
  version.id,
  '--worker',
  'blog',
]
export const publish = [
  'deploy',
  '--prebuilt',
  '--no-provision',
  '--worker',
  'blog',
]
export const whoami = ['auth', 'whoami', '--json']
export const queryLedger = [
  'd1',
  'query',
  database.uuid,
  '--sql',
  "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'd1_migrations'",
]
export const selectApplied = [
  'd1',
  'query',
  database.uuid,
  '--sql',
  'SELECT name FROM d1_migrations ORDER BY id',
]
export const apply = [
  'd1',
  'migrations',
  'apply',
  database.uuid,
  '--dir',
  'db/migrate',
]

export class Application {
  readonly root = mkdtempSync(path.join(fixtures, 'copy-deploy-'))

  constructor() {
    this.write('package.json', {
      name: 'blog',
      type: 'module',
      dependencies: { '@pistonjs/core': '*' },
    })

    this.write('account.json', {
      calls: [],
      accounts: [account],
      d1: [],
      r2: [],
      kv: [],
      queues: [],
      secrets: [],
    } satisfies AccountState)

    this.write('node_modules/cf/package.json', {
      name: 'cf',
      type: 'module',
      bin: { cf: './bin.mjs' },
    })

    copyFileSync(
      path.join(import.meta.dirname, 'fake-cf.mjs'),
      path.join(this.root, 'node_modules/cf/bin.mjs'),
    )

    this.write(
      'vite.config.mjs',
      `
      import { mkdirSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs'
      const output = '.cloudflare/output/v1'
      export default {
        logLevel: 'silent',
        builder: {
          async buildApp(builder) {
            mkdirSync(output + '/workers/default', { recursive: true })
            const raw = readFileSync('root.json', 'utf8')
            try {
              const root = JSON.parse(raw)
              writeFileSync(
                output + '/config.json',
                JSON.stringify({ ...root, buildContext: { mode: builder.config.mode } }),
              )
            } catch {
              writeFileSync(output + '/config.json', raw)
            }
            copyFileSync('worker.json', output + '/workers/default/worker.config.json')
            builder.environments.client.isBuilt = true
          },
        },
      }
    `,
    )

    this.build({})
  }

  build(
    env: Record<string, unknown>,
    worker: Record<string, unknown> = {},
    accountId?: string,
  ): void {
    this.write('root.json', {
      settings: { accountId },
      buildContext: { mode: 'production' },
    })

    this.write('worker.json', {
      name: 'blog',
      compatibilityDate: '2026-12-16',
      env,
      ...worker,
    })
  }

  usePistonBuild(): void {
    const packages = path.join(this.root, 'node_modules/@pistonjs')
    mkdirSync(packages, { recursive: true })

    symlinkSync(
      path.resolve(import.meta.dirname, '../..'),
      path.join(packages, 'cli'),
      'junction',
    )

    for (const entry of ['app', 'config', 'package.json', 'tsconfig.json']) {
      cpSync(path.join(fixtures, 'jobs', entry), path.join(this.root, entry), {
        recursive: true,
      })
    }

    this.write(
      'vite.config.mjs',
      `
      import { piston } from '@pistonjs/cli/vite'
      export default { plugins: [piston()], logLevel: 'silent' }
    `,
    )

    this.write(
      'cloudflare.config.ts',
      `
      import { bindings, defineWorker } from '@pistonjs/cli/config'

      export default {
        worker: defineWorker({
          name: 'blog',
          env: { JOBS: bindings.queue({ name: 'blog-jobs' }) },
        }),
      }
    `,
    )
  }

  useDatabase(id = database.uuid): void {
    this.write('package.json', {
      name: 'blog',
      type: 'module',
      dependencies: { '@pistonjs/core': '*', '@pistonjs/database': '*' },
    })

    this.build({ DB: { type: 'd1', id } })

    this.write(
      `db/migrate/${firstMigration}`,
      'CREATE TABLE posts (id INTEGER PRIMARY KEY);',
    )

    this.write(
      `db/migrate/${nextMigration}`,
      'ALTER TABLE posts ADD COLUMN title TEXT;',
    )

    this.prepare({ d1: [database] })
  }

  prepare(state: Partial<AccountState>): void {
    this.write('account.json', { ...this.state(), ...state })
  }

  state(): AccountState {
    return JSON.parse(this.read('account.json')) as AccountState
  }

  calls(): string[][] {
    return this.state().calls.map(({ args }) => args)
  }

  read(file: string): string {
    return readFileSync(path.join(this.root, file), 'utf8')
  }

  write(file: string, value: unknown): void {
    mkdirSync(path.dirname(path.join(this.root, file)), { recursive: true })

    writeFileSync(
      path.join(this.root, file),
      typeof value === 'string' ? value : JSON.stringify(value),
    )
  }

  remove(file: string): void {
    rmSync(path.join(this.root, file))
  }

  deploy({ args = [], ...options }: RunOptions = {}): ReturnType<
    Application['run']
  > {
    return this.run(['deploy', ...args], options)
  }

  async run(
    args: readonly string[],
    { env = {}, answers }: Omit<RunOptions, 'args'> = {},
  ): Promise<{
    status: number | null
    stdout: string
    stderr: string
  }> {
    const setup = 'test-terminal.mjs'

    if (answers !== undefined)
      this.write(
        setup,
        `
      Object.defineProperty(process.stdin, 'isTTY', { value: true })
      Object.defineProperty(process.stdout, 'isTTY', { value: true })
    `,
      )

    const command = spawn(
      process.execPath,
      [
        ...(answers === undefined ? [] : ['--import', `./${setup}`]),
        bin,
        ...args,
      ],
      {
        cwd: this.root,
        // Give the test child a synthetic environment and a project-local fake cf.
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          NO_COLOR: '1',
          CI: answers === undefined ? '1' : '',
          ...env,
        },
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: 25_000,
      },
    )

    if (answers !== undefined) {
      const prompts = new Map(Object.entries(answers))
      let seen = ''

      command.stdout.on('data', (chunk: Buffer) => {
        seen += stripVTControlCharacters(chunk.toString())

        for (const [prompt, answer] of prompts) {
          if (!seen.includes(prompt)) continue

          prompts.delete(prompt)
          command.stdin.write(`${answer}\n`)
        }
      })
    } else {
      command.stdin.end()
    }

    const [stdout, stderr, [status]] = await Promise.all([
      text(command.stdout),
      text(command.stderr),
      once(command, 'close') as Promise<[number | null]>,
    ])

    return {
      status,
      stdout: stripVTControlCharacters(stdout).replaceAll('\r', '').trimEnd(),
      stderr: stderr.trimEnd(),
    }
  }

  close(): void {
    rmSync(this.root, { recursive: true })
  }
}
