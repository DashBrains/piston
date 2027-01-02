import { RecordInvalid } from '@pistonjs/database'
import { runInDurableObject } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { expect, test } from 'vitest'
import { Counter } from './counter.js'
import { Product, Store } from './store.js'
import {
  durableObjectStub,
  exportDurableObject,
  jobObjects,
  runWithObjectInstance,
} from '@pistonjs/objects/worker'
import { DurableObject } from '@pistonjs/objects'

function inStore<T>(
  name: string,
  callback: (store: Store) => Promise<T>,
): Promise<T> {
  return runInDurableObject(durableObjectStub(Store, name), (entry) =>
    runWithObjectInstance(Store, entry, callback),
  )
}

test('commits model writes together and returns the callback value', async () => {
  const name = 'transaction-commit'
  const stub = Store.named(name)
  const { id } = await stub.add('Original')

  const returned = await inStore(name, async (store) => {
    expect(Store.current()).toBe(store)
    expect(DurableObject.current()).toBe(store)

    expect(() => Counter.current()).toThrow(
      'Counter.current() was called inside Store',
    )

    expect(() => store.id).toThrow(/Store\.id.*registered/)

    const original = await Product.find(id)

    const returned = await Store.current().transaction(async () => {
      await original.update({ title: 'Updated' })

      return Product.create({ title: 'Added' })
    })

    expect(returned).toBeInstanceOf(Product)

    return returned.id
  })

  expect(() => Store.current()).toThrow(
    /Store\.current\(\).*outside a Durable Object/,
  )

  expect(await stub.products()).toMatchObject([
    { id, title: 'Updated' },
    { id: returned, title: 'Added' },
  ])
})

test('rolls back on throw and preserves the same error object', async () => {
  const name = 'transaction-rollback'
  const stub = Store.named(name)
  const { id } = await stub.add('Original')
  const error = new RecordInvalid('Product', { title: ['Already taken'] })

  await inStore(name, async (store) => {
    await expect(
      store.transaction(async () => {
        await store.change(id, 'Updated')
        await store.add('Added')
        throw error
      }),
    ).rejects.toBe(error)
  })

  expect(await stub.products()).toMatchObject([{ id, title: 'Original' }])
})

test('rolls back a failed nested transaction when the outer callback catches it', async () => {
  const name = 'transaction-nested'
  const stub = Store.named(name)

  await inStore(name, (store) =>
    store.transaction(async () => {
      await store.add('Before')

      await expect(
        store.transaction(async () => {
          await store.add('Inner')
          throw new Error('Inner failed')
        }),
      ).rejects.toThrow('Inner failed')

      await store.add('After')
    }),
  )

  expect(await stub.products()).toMatchObject([
    { title: 'Before' },
    { title: 'After' },
  ])
})

test('serializes concurrent updates that pause after reading', async () => {
  const stub = Store.named('transaction-concurrent')
  const { id } = await stub.add('Original')

  await Promise.all([
    stub.appendTitle(id, 'x'),
    stub.appendTitle(id, 'x'),
    stub.appendTitle(id, 'x'),
  ])

  expect(await stub.products()).toMatchObject([{ id, title: 'Originalxxx' }])
})

test('rejects self-RPC inside a transaction and allows calls to another instance', async () => {
  const name = 'transaction-rpc'
  const stub = Store.named(name)
  const other = 'transaction-other'

  await inStore(name, async (store) => {
    await expect(
      store.transaction(async () => {
        await store.add('Tentative')
        await Store.named(name).add('Self RPC')
      }),
    ).rejects.toThrow('Store cannot call itself over RPC during a transaction')

    await store.transaction(() => Store.named(other).add('Remote'))
    await Store.named(name).add('After')
  })

  expect(await stub.products()).toMatchObject([{ title: 'After' }])

  expect(await Store.named(other).products()).toMatchObject([
    { title: 'Remote' },
  ])
})

test('current() names the mistake when a constructor calls it', async () => {
  class EarlyStore extends DurableObject {
    readonly early = EarlyStore.current()
  }

  const Early = exportDurableObject(EarlyStore)

  await runInDurableObject(
    durableObjectStub(Store, 'early'),
    (_entry, state) => {
      expect(() => new Early(state, env)).toThrow(
        'EarlyStore.current() was called while EarlyStore is being constructed',
      )
    },
  )
})

test('keeps the address of the shared object for its jobs', async () => {
  const stub = durableObjectStub(Store)

  const address = await runInDurableObject(stub, (entry) =>
    runWithObjectInstance(Store, entry, () => jobObjects(Store).current()),
  )

  expect(address).toEqual({ class: 'Store', name: '~piston:shared' })
})
