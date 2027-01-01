import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { type PreviewServer, createBuilder, preview } from 'vite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { generateFailedJobFiles } from '../src/generators/index.js'
import { migrate } from '../src/migrations/migrate.js'
import { piston } from '../src/vite/index.js'
import { fixtures } from './support/models-fixture.js'

let root = ''
let server: PreviewServer | undefined

beforeEach(() => {
  root = mkdtempSync(path.join(fixtures, 'copy-object-migration-'))
  const fixture = path.join(fixtures, 'objects')

  for (const entry of ['app', 'config', 'db', 'package.json']) {
    cpSync(path.join(fixture, entry), path.join(root, entry), {
      recursive: true,
    })
  }
})

afterEach(async () => {
  await server?.close()
  server = undefined
  rmSync(root, { recursive: true })
})

function settings() {
  return {
    root,
    configFile: false as const,
    logLevel: 'silent' as const,
    plugins: [piston()],
  }
}

const initialObjectVersion = '20261231000000'
const pendingObjectVersion = '20261231000001'
const initialObjectFile = `${initialObjectVersion}_create_source.sql`
const pendingObjectFile = `${pendingObjectVersion}_copy_source.sql`

async function setupObjectMigrationQueue(): Promise<void> {
  const migrations = path.join(root, 'db/objects/migration_probe')
  mkdirSync(migrations, { recursive: true })

  writeFileSync(
    path.join(migrations, initialObjectFile),
    'CREATE TABLE source (id INTEGER PRIMARY KEY);',
  )

  writeFileSync(
    path.join(migrations, pendingObjectFile),
    'CREATE TABLE copied AS SELECT id FROM source;',
  )

  writeFileSync(
    path.join(root, 'db/migrate/20261231000001_queue_events.sql'),
    'CREATE TABLE queue_events (id INTEGER PRIMARY KEY, target TEXT, attempt INTEGER, delay INTEGER);',
  )

  writeFileSync(
    path.join(root, 'app/objects/migration_probe.ts'),
    `export class MigrationProbe extends ApplicationObject {
      static readonly lookup = [] as const

      async sleepBeforeMigration(broken: boolean) {
        const { storage } = this.ctx
        storage.sql.exec('DROP TABLE copied')
        if (broken) storage.sql.exec('DROP TABLE source')
        storage.kv.put('~piston:migrations', ['${initialObjectFile}'])
        await storage.sync()
        this.ctx.abort('Put the migration probe to sleep.')
      }

      result() {
        return this.ctx.storage.sql.exec('SELECT id FROM copied').toArray()
      }
    }`,
  )

  writeFileSync(
    path.join(root, 'config/routes.ts'),
    `export default routes((r) => {
      r.post('/objects/:state', async (c) => {
        const object = await MigrationProbe.create()
        const state = c.req.param('state')

        if (state !== 'current') {
          try {
            await object.sleepBeforeMigration(state === 'broken')
          } catch (error) {
            if (!String(error).includes('Put the migration probe to sleep.')) throw error
          }
        }

        return c.json(object.id)
      })
      r.get('/objects/:id', async (c) => {
        const object = await MigrationProbe.find(c.req.param('id'))
        return c.json(await object.result())
      })
      r.post('/jobs', async (c) => {
        await c.env.JOBS.send(await c.req.json(), { contentType: 'json' })
        return c.body(null, 202)
      })
      r.get('/jobs', async (c) => {
        const { results } = await c.env.DB.prepare(
          'SELECT target, attempt, delay FROM queue_events ORDER BY id',
        ).all()
        return c.json(results)
      })
      r.get('/failed-jobs', async (c) => c.json(await FailedJob.order('id')))
      r.post('/failed-jobs/:id/retry', async (c) => {
        await (await FailedJob.find(c.req.param('id'))).retry()
        return c.body(null, 202)
      })
    })`,
  )

  await generateFailedJobFiles(root, {})
  await migrate(root)
}

test('the built Worker migrates sleeping objects, retries older code and records failed migrations at once', async () => {
  await setupObjectMigrationQueue()

  const builder = await createBuilder({
    ...settings(),
    plugins: [
      piston(),
      {
        name: 'test-object-migration-retry-delays',
        enforce: 'pre',
        transform(code, id) {
          if (!id.endsWith('/.piston/worker.ts')) return

          // Keep real deliveries and attempts. Record the requested delay and
          // ask the local broker to redeliver the message immediately.
          return `${code.replace('export default {', 'const worker = {')}
            export default {
              ...worker,
              async queue(batch, env) {
                if (batch.queue === failedQueue) return worker.queue(batch, env)

                const writes = []
                const messages = batch.messages.map((message) => {
                  const record = (delay: number | null) => {
                    writes.push(env.DB.prepare(
                      'INSERT INTO queue_events (target, attempt, delay) VALUES (?, ?, ?)',
                    ).bind(message.body.object.name, message.attempts, delay).run())
                  }
                  return {
                    id: message.id,
                    timestamp: message.timestamp,
                    attempts: message.attempts,
                    body: message.body,
                    ack() {
                      record(null)
                      message.ack()
                    },
                    retry(options) {
                      record(options.delaySeconds)
                      message.retry({ delaySeconds: 0 })
                    },
                  }
                })
                await worker.queue({ queue: batch.queue, messages }, env)
                await Promise.all(writes)
              },
            }`
        },
      },
    ],
  })

  await builder.buildApp()
  server = await preview({ ...settings(), preview: { port: 0 } })
  const url = server.resolvedUrls?.local[0]

  if (url === undefined) throw new Error('The preview server is not listening.')

  async function send(
    request: string,
    options?: RequestInit,
  ): Promise<Response> {
    const response = await fetch(new URL(request, url), options)
    expect(response.ok, await response.clone().text()).toBe(true)

    return response
  }

  async function createObject(state: string): Promise<string> {
    const id = await (
      await send(`/objects/${state}`, { method: 'POST' })
    ).json()

    if (typeof id !== 'string')
      throw new Error('The probe did not return an object ID.')

    return id
  }

  async function enqueue(name: string, versions: string[]): Promise<void> {
    const body = {
      job: '~piston:migrate-object',
      args: { versions },
      object: { class: 'MigrationProbe', name },
    }

    const response = await send('/jobs', {
      method: 'POST',
      body: JSON.stringify(body),
    })

    expect(response.status).toBe(202)
  }

  const sleeping = await createObject('sleeping')
  const current = await createObject('current')
  const broken = await createObject('broken')
  const versions = [initialObjectVersion, pendingObjectVersion]
  const futureVersion = '20261231000002'

  await enqueue(sleeping, versions)
  await enqueue(current, versions)

  const wait = { timeout: 20_000, interval: 100 }

  await vi.waitFor(async () => {
    const events = await (await send('/jobs')).json()

    expect(events).toHaveLength(2)

    expect(events).toEqual(
      expect.arrayContaining(
        [sleeping, current].map((target) => ({
          target,
          attempt: 1,
          delay: null,
        })),
      ),
    )
  }, wait)

  expect(await (await send(`/objects/${sleeping}`)).json()).toEqual([])
  await enqueue(current, [...versions, futureVersion])
  await enqueue(broken, versions)

  await vi.waitFor(async () => {
    const events = (await (await send('/jobs')).json()) as {
      target: string
      attempt: number
      delay: number | null
    }[]

    const retries = events.filter(
      ({ target, delay }) => target === current && delay !== null,
    )

    expect(retries.map(({ attempt }) => attempt)).toEqual([1, 2, 3, 4, 5, 6])
    expect(retries[0]?.delay).toBe(3)
    expect(retries[5]?.delay).toBeGreaterThanOrEqual(1298)
  }, wait)

  async function failures() {
    return (await (await send('/failed-jobs')).json()) as {
      id: number
      object: string
      attempts: number
      errorName: string
      errorMessage: string
    }[]
  }

  const target = JSON.stringify({ class: 'MigrationProbe', name: broken })

  const failed = await vi.waitFor(async () => {
    const records = await failures()

    const missing = records.find(
      ({ object }) => JSON.parse(object).name === current,
    )

    const failed = records.find(({ object }) => object === target)

    expect(missing).toMatchObject({ attempts: 7 })

    expect(missing?.errorMessage).toContain(
      `still runs older code, without the migration ${futureVersion}`,
    )

    expect(failed).toMatchObject({ attempts: 1, errorName: 'MigrationFailed' })
    expect(failed?.errorMessage).toContain(pendingObjectFile)
    expect(failed?.errorMessage).toContain('no such table: source')

    if (failed === undefined)
      throw new Error('No broken migration was recorded.')

    return failed
  }, wait)

  await send(`/failed-jobs/${failed.id}/retry`, { method: 'POST' })

  await vi.waitFor(async () => {
    const records = await failures()

    expect(records.filter(({ object }) => object === target)).toEqual([
      expect.objectContaining({
        id: expect.any(Number),
        attempts: 1,
        errorMessage: failed.errorMessage,
      }),
    ])

    expect(records.some(({ id }) => id === failed.id)).toBe(false)
  }, wait)
})
