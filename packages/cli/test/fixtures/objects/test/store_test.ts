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
