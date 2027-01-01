import {
  RecordHasChildren,
  RecordInvalid,
  RecordNotFound,
} from '@pistonjs/database'
import { objectTables } from '@pistonjs/database/objects'
import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from 'cloudflare:test'
import { env, exports } from 'cloudflare:workers'
import { expect, expectTypeOf, test, vi } from 'vitest'
import { Account, Outlet, Part, Product, Store } from './store.js'
import {
  durableObjectStub,
  exportDurableObject,
  runWithObjectInstance,
} from '@pistonjs/objects/worker'

test('uses the storage of the current object class and instance', async () => {
  const left = Store.named('left')
  const right = Store.named('right')
  const outlet = Outlet.named('left')

  expectTypeOf<Extract<keyof typeof left, 'models'>>().toBeNever()
  expect(await left.countsAtWake()).toEqual([0, 0])
  expect(await left.add('Left')).toMatchObject({ id: 1, title: 'Left' })
  expect(await right.add('Right')).toMatchObject({ id: 1, title: 'Right' })
  expect(await outlet.add('Outlet')).toMatchObject({ id: 1, title: 'Outlet' })

  const products = await left.products()

  expect(products).toEqual([
    {
      id: 1,
      title: 'Left',
      createdAt: expect.any(Date),
      updatedAt: expect.any(Date),
    },
  ])

  expect(await right.products()).toMatchObject([{ title: 'Right' }])
  expect(await outlet.products()).toMatchObject([{ title: 'Outlet' }])

  // A development server registers a changed class again under the same name.
  objectTables({ name: 'Store', models: [Product] }, [])

  const message =
    'Product is stored in Outlet and Store objects. Use it in a method on one of those objects.'

  await expect(Product.count()).rejects.toThrow(message)
  await expect(left.readFromEmpty()).rejects.toThrow(message)

  const { results } = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE name = 'products'",
  ).all()

  expect(results).toEqual([])
})

test('refuses an object export with models and no table integration', () => {
  expect(() => exportDurableObject(Store)).toThrow('Add @pistonjs/database')
})

test('keeps native transactions for an object without external field data', async () => {
  const name = 'plain-transaction'
  const store = Store.named(name)
  const { id } = await store.add('Original')

  await runInDurableObject(
    durableObjectStub(Store, name),
    async (entry, { storage }) => {
      expect(Object.hasOwn(storage, 'transaction')).toBe(false)

      const result = await runWithObjectInstance(Store, entry, (instance) =>
        storage.transaction(async (txn) => {
          await instance.change(id, 'Changed')
          txn.rollback()

          return 'callback result'
        }),
      )

      expect(result).toBe('callback result')
    },
  )

  expect(await store.products()).toMatchObject([{ id, title: 'Original' }])
})

test('keeps D1 models and db() on D1 inside an object with tables', async () => {
  await env.DB.prepare(
    'CREATE TABLE accounts (id INTEGER PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)',
  ).run()

  expect(await Store.named('d1').accounts()).toEqual(['D1 account'])
  expect(await Account.count()).toBe(1)

  await runInDurableObject(
    durableObjectStub(Store, 'd1'),
    (_instance, { storage }) => {
      expect(
        storage.sql
          .exec("SELECT name FROM sqlite_master WHERE name = 'accounts'")
          .toArray(),
      ).toEqual([])
    },
  )
})

test('keeps two concurrent objects in their own context after awaiting', async () => {
  const left = Store.named('concurrent-left')
  const right = Store.named('concurrent-right')
  await left.add('Left')
  await right.add('Right')

  const calls = Promise.allSettled([left.interleave(), right.interleave()])

  try {
    await vi.waitFor(async () => {
      expect(
        await Promise.all([left.getArrival(), right.getArrival()]),
      ).toEqual([true, true])
    })
  } finally {
    await Promise.all([left.release(), right.release()])
    await calls
  }

  expect(await calls).toEqual([
    {
      status: 'fulfilled',
      value: [expect.objectContaining({ title: 'Left' })],
    },
    {
      status: 'fulfilled',
      value: [expect.objectContaining({ title: 'Right' })],
    },
  ])
})

test('preserves model writes, queries, associations and SQLite errors', async () => {
  const name = 'persistence'
  const store = Store.named(name)
  const { id } = await store.add('Original')

  const duplicate = await store.add('Original').catch((error: unknown) => error)
  expect(duplicate).toBeInstanceOf(RecordInvalid)

  expect(duplicate).toMatchObject({
    model: 'Product',
    errors: { title: ['Already taken'] },
  })

  const missing = await store.addPart(100).catch((error: unknown) => error)
  expect(missing).toBeInstanceOf(RecordInvalid)

  expect(missing).toMatchObject({
    errors: { productId: ['Does not exist'] },
  })

  await store.change(id, 'Changed')
  await store.addPart(id)
  await store.addInspection(1)
  await expect(store.destroy(id)).rejects.toBeInstanceOf(RecordHasChildren)

  await runInDurableObject(durableObjectStub(Store, name), (entrypoint) =>
    runWithObjectInstance(Store, entrypoint, async () => {
      const product = await Product.include('parts').find(id)
      expect(product.title).toBe('Changed')
      expect(product.parts.map(({ title }) => title)).toEqual(['A part'])
      expect(await Part.count()).toBe(1)

      await (await Product.find(id)).update({ title: 'Updated' })
      expect(await product.reload()).toBe(product)
      expect(product.title).toBe('Updated')
      expect(product.parts).toHaveLength(1)
      expect(await Product.where({ title: 'Updated' }).limit(1).count()).toBe(1)
    }),
  )

  await store.removeInspection()
  await store.destroy(id)
  expect(await store.products()).toEqual([])

  await runInDurableObject(durableObjectStub(Store, name), (entrypoint) =>
    runWithObjectInstance(Store, entrypoint, async () => {
      expect(await Part.count()).toBe(0)
      await expect(Product.find(id)).rejects.toBeInstanceOf(RecordNotFound)
    }),
  )
})

test('includes parents and children for more than 100 IDs', async () => {
  await runInDurableObject(
    durableObjectStub(Store, 'many'),
    (entrypoint, { storage }) =>
      runWithObjectInstance(Store, entrypoint, async () => {
        storage.sql.exec(
          'WITH RECURSIVE numbers(id) AS (SELECT 1 UNION ALL SELECT id + 1 FROM numbers WHERE id < 125) INSERT INTO products (id, title, created_at, updated_at) SELECT id, CAST(id AS TEXT), 1, 1 FROM numbers',
        )

        storage.sql.exec(
          'INSERT INTO parts (product_id, title, created_at, updated_at) SELECT id, title, 1, 1 FROM products ORDER BY id',
        )

        const products = await Product.order('id').include('parts')
        const parts = await Part.order('id').include('product')

        expect(products.map(({ parts }) => parts[0]?.productId)).toEqual(
          parts.map(({ productId }) => productId),
        )

        expect(parts.map(({ product }) => product?.id)).toEqual(
          products.map(({ id }) => id),
        )

        expect(products).toHaveLength(125)
      }),
  )
})

test('wraps fetch, alarm and WebSocket handlers in the object context', async () => {
  const name = 'handlers'
  const native = exports.Store.getByName(name)
  await Store.named(name).add('started')

  const response = await native.fetch('https://object.test/')
  expect(await response.json()).toMatchObject([{ title: 'started' }])

  await runInDurableObject(native, async (entrypoint, { storage }) => {
    await storage.setAlarm(Date.now() + 60_000)
    const socket = new WebSocketPair()[1]
    await entrypoint.webSocketMessage?.(socket, 'message')
    await entrypoint.webSocketClose?.(socket, 1000, '', true)
    await entrypoint.webSocketError?.(socket, new Error('test'))
  })

  expect(await runDurableObjectAlarm(native)).toBe(true)

  expect(
    (await Store.named(name).products()).map(({ title }) => title),
  ).toEqual(['started', 'message', 'close', 'error', 'alarm'])
})

test('keeps cached results beside tables and the migration record after eviction', async () => {
  const name = 'cached-tables'
  const store = Store.named(name)
  const native = durableObjectStub(Store, name)
  await store.add('Saved')
  const cached = await store.cachedProducts()
  await store.add('Added later')
  await evictDurableObject(native)

  expect(await store.countsAtWake()).toEqual([2, 2])
  expect(await store.cachedProducts()).toEqual(cached)

  expect(
    await runInDurableObject(native, (_entrypoint, { storage }) =>
      Array.from(storage.kv.list(), ([key]) => key),
    ),
  ).toEqual([
    '~piston:cache:products',
    '~piston:migrations',
    '~piston:object-name',
  ])
})
