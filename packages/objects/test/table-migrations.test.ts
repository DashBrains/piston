import { MigrationFailed } from '@pistonjs/database'
import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from 'cloudflare:test'
import { exports } from 'cloudflare:workers'
import { expect, test, vi } from 'vitest'
import { WakeStore, older, wakeWith } from './wake-store.js'
import { durableObjectStub } from '@pistonjs/objects/worker'

const migrationsKey = '~piston:migrations'

test('rolls back a failed migration, then wakes with the corrected file and an older addition', async () => {
  const name = 'upgrade'
  const native = durableObjectStub(WakeStore, name)
  const store = WakeStore.named(name)
  wakeWith('broken')

  const failure = await store.bodyAtWake().catch((error: unknown) => error)
  expect(failure).toBeInstanceOf(MigrationFailed)

  expect(failure).toMatchObject({
    object: 'WakeStore',
    migration: '20261231090000_update_posts.sql',
    cause: {
      message:
        'FOREIGN KEY constraint failed: comments refers to a missing row in posts.',
    },
  })

  await expect(store.bodyAtWake()).rejects.toBeInstanceOf(MigrationFailed)

  const log = vi.spyOn(console, 'error').mockImplementation(() => {})

  try {
    const response = await exports.default.fetch(
      `https://worker.test/wake/${name}`,
      {
        headers: { accept: 'application/json' },
      },
    )

    expect(response.status).toBe(500)

    expect(await response.json()).toEqual({
      error: { code: 'internal_error', message: 'Internal server error.' },
    })
  } finally {
    log.mockRestore()
  }

  await runInDurableObject(native, (_entrypoint, { storage }) => {
    expect(storage.kv.get(migrationsKey)).toEqual([
      '20261231080000_create_posts.sql',
    ])

    expect(
      storage.sql.exec('SELECT body FROM posts WHERE id = 1').one(),
    ).toEqual({ body: 'One' })

    expect(
      storage.sql
        .exec("SELECT name FROM sqlite_master WHERE name = 'unfinished'")
        .toArray(),
    ).toEqual([])
  })

  await evictDurableObject(native)
  wakeWith('fixed')
  expect(await store.bodyAtWake()).toBe('One')

  await runInDurableObject(native, (_entrypoint, { storage }) => {
    const sql = storage.sql

    expect(
      sql.exec('SELECT id, body FROM posts ORDER BY id').toArray(),
    ).toEqual([
      { id: 1, body: 'One' },
      { id: 2, body: "It's empty" },
    ])

    expect(
      sql.exec('SELECT post_id FROM comments ORDER BY id').toArray(),
    ).toEqual([{ post_id: 1 }, { post_id: 1 }, { post_id: 2 }])

    expect(sql.exec('SELECT post_id FROM likes').toArray()).toEqual([
      { post_id: 1 },
    ])

    expect(sql.exec('PRAGMA foreign_key_check').toArray()).toEqual([])

    expect(
      sql
        .exec(
          'INSERT INTO posts (created_at, updated_at) VALUES (1, 1) RETURNING id',
        )
        .one(),
    ).toEqual({ id: 4 })

    expect(storage.kv.get(migrationsKey)).toEqual([
      '20261231080000_create_posts.sql',
      '20261231090000_update_posts.sql',
    ])
  })

  wakeWith('older')
  await evictDurableObject(native)
  expect(await store.bodyAtWake()).toBe('One')

  await runInDurableObject(native, (_entrypoint, { storage }) => {
    expect(storage.sql.exec('SELECT DISTINCT source FROM posts').one()).toEqual(
      { source: 'older' },
    )

    expect(storage.kv.get(migrationsKey)).toEqual([
      '20261231080000_create_posts.sql',
      '20261231090000_update_posts.sql',
      older,
    ])
  })
})

test('carries the SQLite error for a failed statement', async () => {
  wakeWith('brokenSql')

  await expect(
    WakeStore.named('broken-statement').bodyAtWake(),
  ).rejects.toMatchObject({
    name: 'MigrationFailed',
    cause: { message: expect.stringContaining('no such table: missing') },
  })
})

test('checks foreign keys when a migration turns their deferral off again', async () => {
  wakeWith('deferralTurnedOff')

  await expect(WakeStore.named('deferral').bodyAtWake()).rejects.toMatchObject({
    name: 'MigrationFailed',
    cause: { message: expect.stringContaining('missing row in posts') },
  })
})

test('runs statements that return rows', async () => {
  wakeWith('results')
  expect(await WakeStore.named('results').bodyAtWake()).toBe('Changed')
})

test('keeps the alarm of an object whose migration fails', async () => {
  const native = durableObjectStub(WakeStore, 'alarm')
  wakeWith('brokenSql')

  await runInDurableObject(native, (_entrypoint, { storage }) =>
    storage.setAlarm(Date.now() + 60_000),
  )

  const log = vi.spyOn(console, 'error').mockImplementation(() => {})

  try {
    expect(await runDurableObjectAlarm(native)).toBe(true)
    expect(log).toHaveBeenCalledWith(expect.any(MigrationFailed))
  } finally {
    log.mockRestore()
  }

  await evictDurableObject(native)
  wakeWith('fixed')
  expect(await runDurableObjectAlarm(native)).toBe(true)

  await runInDurableObject(native, (_entrypoint, { storage }) => {
    expect(
      storage.sql.exec('SELECT body FROM posts ORDER BY id DESC LIMIT 1').one(),
    ).toEqual({ body: 'From the alarm' })
  })
})

test('rolls back synchronous KV and SQLite together when transactionSync throws', async () => {
  const native = exports.Counter.getByName('transaction-sync')

  await runInDurableObject(native, (_entrypoint, { storage }) => {
    storage.kv.put(migrationsKey, ['applied'])
    storage.sql.exec('CREATE TABLE example (id INTEGER PRIMARY KEY)')

    expect(() =>
      storage.transactionSync(() => {
        storage.sql.exec('INSERT INTO example VALUES (1)')
        storage.kv.put(migrationsKey, ['applied', 'failed'])
        throw new Error('Reject this migration.')
      }),
    ).toThrow('Reject this migration.')

    expect(storage.kv.get(migrationsKey)).toEqual(['applied'])
    expect(storage.sql.exec('SELECT id FROM example').toArray()).toEqual([])
  })

  await evictDurableObject(native)

  await runInDurableObject(native, (_entrypoint, { storage }) => {
    expect(storage.kv.get(migrationsKey)).toEqual(['applied'])
    expect(storage.sql.exec('SELECT id FROM example').toArray()).toEqual([])
  })
})
