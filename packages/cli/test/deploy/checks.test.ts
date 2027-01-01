import { afterEach, beforeEach, expect, test } from 'vitest'
import {
  Application,
  account,
  getVersion,
  otherAccount,
  publish,
  version,
  whoami,
  workersList,
} from './application.js'

let app: Application

beforeEach(() => {
  app = new Application()
})

afterEach(() => app.close())

test('shows deploy help for an unknown or incomplete option before building', async () => {
  for (const args of [
    ['--mode', 'staging'],
    ['--secrets-file'],
    ['--secrets-file', '--create-resources'],
    ['--allow-destructive', '--allow-destructive'],
  ]) {
    const result = await app.deploy({ args })

    expect(result.status).toBe(2)

    expect(result.stderr).toContain(
      'piston deploy [environment] [--create-resources] [--secrets-file <file>] [--allow-destructive]',
    )
  }

  expect(app.calls()).toEqual([])
})

test('names the install command if cf cannot resolve from the application', async () => {
  app.write('node_modules/cf/package.json', { name: 'cf', exports: {} })

  expect(await app.deploy()).toEqual({
    status: 1,
    stdout: '',
    stderr:
      'Install the Cloudflare CLI from the application root with pnpm add -D cf@^1.4.0.',
  })

  expect(app.calls()).toEqual([])
})

test('stops before cf when Vite cannot produce the build output', async () => {
  app.write('root.json', '{bad json')

  const result = await app.deploy()
  expect(result.status).toBe(1)

  expect(result.stderr).toBe(
    'The build did not produce a valid .cloudflare/output/v1/config.json.',
  )

  expect(app.calls()).toEqual([])
})

test('rejects a CI override that would publish a different Worker', async () => {
  const result = await app.deploy({
    env: { CLOUDFLARE_CI_OVERRIDE_WORKER_NAME: 'another-worker' },
  })

  expect(result.status).toBe(1)

  expect(result.stderr).toBe(
    'CLOUDFLARE_CI_OVERRIDE_WORKER_NAME selects another-worker, but the build targets blog. Set both to the same Worker before deploying.',
  )

  expect(app.calls()).toEqual([])
})

test('checks secrets and binding IDs together before looking up or creating resources', async () => {
  app.build({
    TOKEN: { type: 'secret' },
    DB: { type: 'd1' },
    FLAGS: { type: 'flagship' },
  })

  const result = await app.deploy({ args: ['--create-resources'] })

  expect(result.status).toBe(1)

  expect(result.stderr).toBe(
    [
      'Missing Worker secrets: TOKEN. Pass --secrets-file <file> to set secrets on the first deploy.',
      'Set id for FLAGS (flagship) in cloudflare.config.ts.',
    ].join('\n'),
  )

  expect(app.calls()).toEqual([whoami, workersList])
})

test('reads dotenv names, skipping assignments inside multiline values and keeping values private', async () => {
  app.build({ TOKEN: { type: 'secret' }, MISSING: { type: 'secret' } })
  app.prepare({ live: version })

  app.write(
    'secrets.env',
    'export TOKEN="a synthetic value\nMISSING=inside the quoted value"\n',
  )

  const result = await app.deploy({ args: ['--secrets-file', 'secrets.env'] })

  expect(result.status).toBe(1)

  expect(result.stderr).toBe(
    'Missing Worker secrets: MISSING. Use cf workers secrets update <name> --worker blog --type secret_text or pass --secrets-file <file>.',
  )

  expect(result.stdout).not.toContain('synthetic value')

  expect(app.calls()).toEqual([
    whoami,
    workersList,
    getVersion,
    ['workers', 'secrets', 'list', '--worker', 'blog'],
  ])
})

test('tells how to generate SECRET_KEY when it is missing on first or later deploys', async () => {
  app.build({ SECRET_KEY: { type: 'secret' }, TOKEN: { type: 'secret' } })

  const first = await app.deploy()
  expect(first.status).toBe(1)

  expect(first.stderr).toBe(
    'Missing Worker secrets: SECRET_KEY, TOKEN. Pass --secrets-file <file> to set secrets on the first deploy. Generate SECRET_KEY with openssl rand -hex 32.',
  )

  app.write('secrets.json', {
    SECRET_KEY: 'a'.repeat(64),
    TOKEN: 'synthetic-token',
  })

  expect(
    (await app.deploy({ args: ['--secrets-file', 'secrets.json'] })).status,
  ).toBe(0)

  app.prepare({ live: version, secrets: ['TOKEN'] })
  const later = await app.deploy()
  expect(later.status).toBe(1)

  expect(later.stderr).toBe(
    'Missing Worker secrets: SECRET_KEY. Use cf workers secrets update <name> --worker blog --type secret_text or pass --secrets-file <file>. Generate SECRET_KEY with openssl rand -hex 32.',
  )
})

test.each([
  [
    'absent.json',
    undefined,
    'Cannot read the secrets file absent.json. ENOENT',
  ],
  [
    'invalid.json',
    { TOKEN: { value: 'synthetic secret' } },
    'The secrets file invalid.json must contain a JSON object of strings or dotenv assignments.',
  ],
  [
    'null.json',
    { TOKEN: null },
    'Missing Worker secrets: TOKEN. Pass --secrets-file <file> to set secrets on the first deploy.',
  ],
])(
  'rejects a missing or unusable secret in %s',
  async (file, body, message) => {
    app.build({ TOKEN: { type: 'secret' }, DB: { type: 'd1' } })

    if (body !== undefined) app.write(file, body)

    const result = await app.deploy({
      args: ['--secrets-file', file, '--create-resources'],
    })

    expect(result.status).toBe(1)
    expect(result.stderr).toContain(message)
    expect(app.calls()).toEqual([whoami, workersList])
  },
)

test('stops on a traffic split and on an unexpected Cloudflare response', async () => {
  app.prepare({ live: version, split: true })
  const split = await app.deploy({ args: ['--create-resources'] })

  expect(split.status).toBe(1)

  expect(split.stderr).toBe(
    'blog splits traffic across Worker versions. Finish the traffic split first.',
  )

  expect(app.calls()).toEqual([whoami, workersList])

  app.prepare({ calls: [], invalidDeployment: true })
  const malformed = await app.deploy()

  expect(malformed.status).toBe(1)

  expect(malformed.stderr).toBe(
    'cf workers deployments list returned an unexpected response.',
  )

  expect(app.calls()).toEqual([whoami, workersList])
})

test('stops when a model has no migration yet', async () => {
  app.usePistonBuild()

  app.write(
    'app/models/application_model.ts',
    'export class ApplicationModel extends Model {}\n',
  )

  app.write(
    'app/models/post.ts',
    'export class Post extends ApplicationModel.fields({ title: string() }) {}\n',
  )

  const result = await app.deploy({ args: ['--create-resources'] })

  expect(result.status).toBe(1)

  expect(result.stderr).toBe(
    'Models need migrations for posts. Run piston generate migration.',
  )

  expect(app.state()).toMatchObject({ d1: [], queues: [] })
  expect(app.state().published).toBeUndefined()
})

test('requires a transition for a renamed Durable Object and preserves the entry after provisioning', async () => {
  const old = { type: 'durable-object', storage: 'sqlite' }

  const transition = {
    type: 'durable-object',
    state: 'renamed',
    renamedTo: 'Shop',
  }

  app.prepare({
    live: {
      ...version,
      exports: {
        Store: old,
        Former: {
          type: 'durable-object',
          state: 'renamed',
          renamed_to: 'Store',
        },
      },
    },
  })

  app.build({ BUCKET: { type: 'r2' } }, { exports: { Shop: old } })

  const missing = await app.deploy({ args: ['--create-resources'] })
  expect(missing.status).toBe(1)

  expect(missing.stderr).toBe(
    [
      'The deployed Worker has the Durable Object class Store. Add its transition to worker.exports in cloudflare.config.ts.',
      "To keep its data when renaming it, add \"Store\": { type: 'durable-object', state: 'renamed', renamedTo: 'NewClassName' }.",
      'Marking it as deleted erases the data of every Store object.',
    ].join('\n'),
  )

  expect(app.calls()).toEqual([whoami, workersList, getVersion])

  app.build(
    { BUCKET: { type: 'r2' } },
    { exports: { Shop: old, Store: transition } },
  )

  expect((await app.deploy({ args: ['--create-resources'] })).status).toBe(0)

  expect(app.state().published).toMatchObject({
    exports: { Shop: old, Store: transition },
  })
})

test('chooses an account from the environment, build output, or terminal', async () => {
  app.prepare({ accounts: [account, otherAccount] })
  const ambiguous = await app.deploy()

  expect(ambiguous.status).toBe(1)

  expect(ambiguous.stderr).toBe(
    'Cloudflare returned several accounts. Set CLOUDFLARE_ACCOUNT_ID to choose one.',
  )

  expect(app.calls()).toEqual([whoami])

  app.prepare({ calls: [] })
  app.build({}, {}, account.id)

  expect(
    (await app.deploy({ env: { CLOUDFLARE_ACCOUNT_ID: otherAccount.id } }))
      .status,
  ).toBe(0)

  expect(app.calls()).toEqual([workersList, publish, workersList])

  expect(
    app.state().calls.every((call) => call.account === otherAccount.id),
  ).toBe(true)

  app.prepare({ calls: [], live: version })
  expect((await app.deploy()).status).toBe(0)

  expect(app.calls()).toEqual([workersList, getVersion, publish, workersList])

  expect(app.state().calls.every((call) => call.account === account.id)).toBe(
    true,
  )

  app.prepare({ calls: [], live: version })
  app.build({})

  const selected = await app.deploy({
    answers: { 'Type a number from 1 to 2: ': '2' },
  })

  expect(selected.status).toBe(0)
  expect(selected.stdout).toContain('Choose a Cloudflare account.')

  expect(selected.stdout).toContain(
    `  2. ${otherAccount.name} (${otherAccount.id})`,
  )

  expect(app.calls()).toEqual([
    whoami,
    workersList,
    getVersion,
    publish,
    workersList,
  ])

  expect(
    app
      .state()
      .calls.slice(1)
      .every((call) => call.account === otherAccount.id),
  ).toBe(true)
})

test('asks for sign-in only with a terminal and handles a configured account with expired authentication', async () => {
  app.prepare({ signedOut: true })
  const ci = await app.deploy()

  expect(ci.status).toBe(1)

  expect(ci.stderr).toBe(
    'Cloudflare authentication is required. Set CLOUDFLARE_API_TOKEN.',
  )

  expect(app.calls()).toEqual([whoami])

  const interactive = await app.deploy({ answers: {} })
  expect(interactive.status).toBe(0)
  expect(interactive.stdout).toContain('Signed in to Cloudflare.')

  expect(app.calls()).toEqual([
    whoami,
    whoami,
    ['auth', 'login'],
    whoami,
    workersList,
    publish,
    workersList,
  ])

  app.prepare({ signedOut: true, calls: [] })
  app.build({}, {}, account.id)
  expect((await app.deploy()).stderr).toBe(ci.stderr)
  expect(app.calls()).toEqual([workersList])

  app.prepare({ calls: [] })

  const rejected = await app.deploy({
    env: { CLOUDFLARE_API_TOKEN: 'synthetic-token' },
    answers: {},
  })

  expect(rejected.stderr).toBe(
    'Cloudflare rejected CLOUDFLARE_API_TOKEN. The token is invalid, disabled or expired.',
  )

  expect(app.calls()).toEqual([workersList])
})
