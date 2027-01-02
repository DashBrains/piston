import { runInDurableObject } from 'cloudflare:test'
import { exports } from 'cloudflare:workers'
import { runWithObjectInstance } from '@pistonjs/objects/worker'
import { expect, test } from 'vitest'

test('Store migrates its tables on wake and isolates rows per instance', async () => {
  const books = await Store.named('alpha').addCategory('Books')

  const guide = await Store.named('alpha').addProduct({
    name: 'Field Guide',
    price: 25,
    categoryId: books.id,
  })

  expect(guide).toMatchObject({
    name: 'Field Guide',
    price: 25,
    categoryId: books.id,
  })

  const alphaProducts = await Store.named('alpha').products()
  expect(alphaProducts).toHaveLength(1)

  expect(alphaProducts[0]).toMatchObject({
    name: 'Field Guide',
    category: { id: books.id, name: 'Books' },
  })

  expect(await Store.named('beta').products()).toEqual([])

  await Store.named('alpha').removeCategory(books.id)
  expect(await Store.named('alpha').products()).toEqual([])
})

test('object models cannot be queried outside their object class', async () => {
  await expect(Product.order('id')).rejects.toThrow(/Product.*Store/)
})

test('runInObject lets a test use the models of an object', async () => {
  const saved = await runInObject(Store, 'gamma', async () => {
    const { id } = await Category.create({ name: 'Games' })

    return Product.create({ name: 'Chess', categoryId: id })
  })

  expect(await Store.named('gamma').products()).toMatchObject([
    { id: saved.id, name: 'Chess' },
  ])

  const products = await runInObject(Store, 'gamma', () => Product.order('id'))
  expect(products.map(({ name }) => name)).toEqual(['Chess'])
})

test('r.inside runs resources inside the selected Store and supports hostnames', async () => {
  const createdAcme = await request.json.post('/stores/acme/products', {
    name: 'Anvil',
    price: 40,
    category: 'Tools',
  })

  expect(createdAcme.status).toBe(201)
  const anvil = (await createdAcme.json()) as { id: number; name: string }
  expect(anvil.name).toBe('Anvil')

  const createdGlobex = await request.json.post('/stores/globex/products', {
    name: 'Hammock',
    price: 80,
    category: 'Relax',
  })

  expect(createdGlobex.status).toBe(201)

  const acmeProducts = await request.json.get('/stores/acme/products')

  expect(await acmeProducts.json()).toMatchObject([
    { name: 'Anvil', price: 40 },
  ])

  const updated = await request.json.patch(
    `/stores/acme/products/${anvil.id}`,
    { price: 55 },
  )

  expect(updated.status).toBe(200)
  expect(await updated.json()).toMatchObject({ name: 'Anvil', price: 55 })

  const deleted = await request.json.delete(`/stores/acme/products/${anvil.id}`)
  expect(deleted.status).toBe(204)

  const afterDelete = await request.json.get('/stores/acme/products')
  expect(await afterDelete.json()).toEqual([])
})

test('routes and RPC methods enqueue jobs in the same object and enqueueJob can send them outside', async () => {
  const created = await request.json.post('/stores/acme/products', {
    name: 'Rope',
    price: 10,
  })

  const rope = (await created.json()) as { id: number }

  // Enqueued inside r.inside -> runs inside Store 'acme', chains TagProductJob in 'acme'.
  const queued = await request.json.post(
    `/stores/acme/products/${rope.id}/restock`,
    { add: 5, tag: 'sale' },
  )

  expect(queued.status).toBe(202)

  assertEnqueued(RestockProductJob, {
    productId: rope.id,
    add: 5,
    tag: 'sale',
  })

  await runJobs()

  assertEnqueued(TagProductJob, { productId: rope.id, tag: 'sale' })

  const afterJobs = await request.json.get(`/stores/acme/products/${rope.id}`)

  expect(await afterJobs.json()).toMatchObject({
    name: 'Rope [sale]',
    price: 15,
  })

  // Other stores are untouched.
  expect(await Store.named('globex').products()).toEqual([])

  // now() runs immediately inside the object.
  const immediate = await request.json.post(
    `/stores/acme/products/${rope.id}/restock-now`,
    { add: 7 },
  )

  expect(immediate.status).toBe(200)
  expect(await immediate.json()).toMatchObject({ price: 22 })

  const store = Store.named('acme')
  await store.queueRestock(rope.id, 3)
  await store.queueOutsideAudit('rpc-audit')
  assertEnqueued(AuditItemJob, { name: 'rpc-audit' })
  await runJobs()

  expect(await store.products()).toMatchObject([{ id: rope.id, price: 25 }])
  const items = await Item.order('id')
  expect(items.map(({ name }) => name)).toEqual(['rpc-audit'])
})

test('object jobs preserve error classes and drop RecordNotFound', async () => {
  const created = await request.json.post('/stores/acme/products', {
    name: 'Boots',
    price: 20,
  })

  const boots = (await created.json()) as { id: number }

  // Missing record inside the object is dropped cleanly by runJobs().
  await request.json.post('/stores/acme/products/999/restock', { add: 1 })
  await runJobs()

  // Custom error keeps its class across ~piston:job RPC.
  await request.json.post(`/stores/acme/products/${boots.id}/restock`, {
    add: 1,
    fail: 'quota',
  })

  await expect(runJobs()).rejects.toBeInstanceOf(QuotaExceeded)
})

test('an unnamed object rejects implicit job routing', async () => {
  const namespace = exports.Store
  const store = namespace.get(namespace.newUniqueId())

  await runInDurableObject(store, (entry) =>
    runWithObjectInstance(Store, entry, async (instance) => {
      await expect(instance.queueRestock(1, 1)).rejects.toThrow(
        /Store.*has no name.*enqueueJob/,
      )

      await instance.queueOutsideAudit('unnamed')
    }),
  )

  assertNotEnqueued(RestockProductJob)

  await runJobs()
  expect(await Item.order('id')).toMatchObject([{ name: 'unnamed' }])
})

test('runInObject and timers enqueue jobs in the same object', async () => {
  const store = Store.named('timers')

  const lanternId = await runInObject(Store, 'timers', async (instance) => {
    expect(Store.current()).toBe(instance)
    const { id: categoryId } = await Category.create({ name: 'Camping' })

    const lantern = await Product.create({
      name: 'Lantern',
      price: 15,
      categoryId,
    })

    await RestockProductJob.laterAll([{ productId: lantern.id, add: 2 }])

    return lantern.id
  })

  await store.scheduleRestock(lanternId, 10)
  await runTimers(Store, 'timers')
  await runJobs()

  const products = await store.products()
  expect(products).toMatchObject([{ id: lanternId, price: 27 }])
})
