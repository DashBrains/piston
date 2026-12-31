import { RecordNotFound } from '@pistonjs/database'
import { runInDurableObject } from 'cloudflare:test'
import { env, exports } from 'cloudflare:workers'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { RegistryOutlet, RegistryStore } from './registry-store.js'
import {
  expectEmpty,
  interceptStore,
  resetRegistry,
} from './registry-storage.js'
import { durableObjectStub } from '@pistonjs/objects/worker'
import { RegisteredObject } from '@pistonjs/objects/registry'

const create = (domain: string) =>
  RegistryStore.create({ domain, market: 'CA' })

beforeEach(resetRegistry)
afterEach(() => vi.restoreAllMocks())

test('destroy aborts a busy instance and keeps calls out until clearing finishes', async () => {
  const store = await create('busy.example')
  const pending = Promise.allSettled([store.waitToWrite()])

  await vi.waitFor(async () => expect(await store.waiting()).toBe(true))

  await runInDurableObject(
    durableObjectStub(RegistryStore, store.id),
    async (_wrapper, { storage }) => {
      await storage.setAlarm(Date.now() + 60_000)
    },
  )

  await interceptStore(
    '~piston:clear',
    async (_id, call) => {
      await expect(
        RegistryStore.get(store.id).release(),
      ).rejects.toBeInstanceOf(RecordNotFound)

      await expect(RegistryStore.find(store.id)).rejects.toBeInstanceOf(
        RecordNotFound,
      )

      return call()
    },
    () => store.destroy(),
  )

  expect(await pending).toEqual([
    { status: 'rejected', reason: expect.any(RecordNotFound) },
  ])

  await expectEmpty(durableObjectStub(RegistryStore, store.id))

  await runInDurableObject(
    durableObjectStub(RegistryStore, store.id),
    async (_wrapper, { storage }) => {
      expect(await storage.getAlarm()).toBeNull()
    },
  )
})

test.each(['~piston:retire', '~piston:clear'])(
  'destroy resumes after a failed %s RPC',
  async (method) => {
    const store = await create(`${method}.example`)
    await store.add('kept until clear')

    await interceptStore(
      method,
      async () => {
        throw new Error('Interrupted RPC.')
      },
      async () => {
        await expect(store.destroy()).rejects.toThrow('Interrupted RPC.')
      },
    )

    const row = await RegisteredObject.where({ uuid: store.id }).first()
    expect(row?.state).toBe('deleting')

    await expect(RegistryStore.find(store.id)).rejects.toBeInstanceOf(
      RecordNotFound,
    )

    if (method === '~piston:clear') {
      await expect(RegistryStore.get(store.id).titles()).rejects.toBeInstanceOf(
        RecordNotFound,
      )
    }

    await store.destroy()
    expect(await RegisteredObject.where({ uuid: store.id }).first()).toBeNull()
    await expectEmpty(durableObjectStub(RegistryStore, store.id))
  },
)

test.each([
  ['UPDATE', 'ready'],
  ['DELETE', 'deleting'],
] as const)(
  'destroy resumes after a failed D1 %s',
  async (operation, state) => {
    const store = await create(`${operation}.example`)
    await store.add('kept until clear')

    await env.DB.prepare(
      `CREATE TRIGGER interrupt_registry BEFORE ${operation} ON registered_objects
     BEGIN SELECT RAISE(ABORT, 'Interrupted registry write.'); END`,
    ).run()

    try {
      await expect(store.destroy()).rejects.toThrow(
        'Interrupted registry write.',
      )

      expect(
        (await RegisteredObject.where({ uuid: store.id }).first())?.state,
      ).toBe(state)
    } finally {
      await env.DB.prepare('DROP TRIGGER interrupt_registry').run()
    }

    await store.destroy()
    expect(await RegisteredObject.where({ uuid: store.id }).first()).toBeNull()
    await expectEmpty(durableObjectStub(RegistryStore, store.id))
  },
)

test('a second destroy that arrives late leaves the cleared object empty', async () => {
  const store = await create('twice.example')
  const namespace = exports.RegistryStore

  await interceptStore(
    '~piston:clear',
    async () => {
      throw new Error('Interrupted RPC.')
    },
    async () => {
      await expect(store.destroy()).rejects.toThrow('Interrupted RPC.')

      await interceptStore(
        '~piston:retire',
        async (_id, retire) => {
          // The first destroy finishes before this call reaches the object.
          await runInDurableObject(
            namespace.getByName(store.id),
            (_wrapper, { storage }) => storage.deleteAll(),
          )

          return retire()
        },
        async () => {
          await expect(store.destroy()).rejects.toThrow('Interrupted RPC.')
        },
      )
    },
  )

  await expectEmpty(durableObjectStub(RegistryStore, store.id))
})

test('a row that cannot be cleaned up moves behind the other old rows', async () => {
  const now = Date.parse('2026-01-01T00:00:00Z')
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const stores = []

  for (let index = 0; index < 6; index++) {
    stores.push(await create(`stuck${index}.example`))
  }

  await env.DB.prepare("UPDATE registered_objects SET state = 'deleting'").run()

  clock.mockReturnValue(now + 10 * 60_000 + 1)
  const last = stores[5]?.id ?? ''

  await interceptStore(
    '~piston:retire',
    async (id, call) => {
      if (id !== last) throw new Error('Interrupted RPC.')

      return call()
    },
    async () => {
      await RegistryOutlet.create()
      expect(await RegisteredObject.where({ uuid: last }).count()).toBe(1)
      await RegistryOutlet.create()
      expect(await RegisteredObject.where({ uuid: last }).count()).toBe(0)
    },
  )
})

test('a create that wakes after its row was swept clears its object again', async () => {
  const now = Date.parse('2026-01-01T00:00:00Z')
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  const reserved = Promise.withResolvers<string>()
  const resume = Promise.withResolvers<void>()

  const creating = Promise.allSettled([
    interceptStore(
      '~piston:initialize',
      async (id, call) => {
        reserved.resolve(id)
        await resume.promise

        return call()
      },
      () => create('paused.example'),
    ),
  ])

  const id = await reserved.promise

  try {
    expect((await RegisteredObject.where({ uuid: id }).first())?.state).toBe(
      'pending',
    )

    await expect(RegistryStore.find(id)).rejects.toBeInstanceOf(RecordNotFound)

    clock.mockReturnValue(now + 10 * 60_000 + 1)
    const outlet = await RegistryOutlet.create()
    await outlet.destroy()
    expect(await RegisteredObject.where({ uuid: id }).first()).toBeNull()
  } finally {
    resume.resolve()
    await creating
  }

  expect(await creating).toEqual([
    { status: 'rejected', reason: expect.any(RecordNotFound) },
  ])

  await expectEmpty(durableObjectStub(RegistryStore, id))
})
