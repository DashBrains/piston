import { type env } from 'cloudflare:workers'
import { expect, expectTypeOf, test } from 'vitest'

test('controllers write and read objects with bucket()', async () => {
  expectTypeOf<typeof env.BUCKET>().toEqualTypeOf<R2Bucket>()
  expectTypeOf(bucket()).toEqualTypeOf<R2Bucket>()
  const stored: StoredFile | null = null
  expect(stored).toBeNull()

  const missing = await request.json.get('/blobs/greeting.txt')
  expect(missing.status).toBe(404)

  const written = await request.json.put('/blobs/greeting.txt', {
    body: 'hello from r2',
  })

  expect(written.status).toBe(200)
  expect(await written.json()).toEqual({ key: 'greeting.txt', size: 13 })

  const read = await request.json.get('/blobs/greeting.txt')
  expect(read.status).toBe(200)

  expect(await read.json()).toEqual({
    key: 'greeting.txt',
    body: 'hello from r2',
  })
})

test('resets the R2 bucket before the next test (1)', async () => {
  await bucket().put('isolated.txt', 'only in test 1')

  const object = await bucket().get('isolated.txt')
  expect(await object?.text()).toBe('only in test 1')
})

test('resets the R2 bucket before the next test (2)', async () => {
  expect(await bucket().get('isolated.txt')).toBeNull()
  expect((await bucket().list()).objects).toEqual([])
})

test('local variables and parameters can shadow bucket', () => {
  const fromParameter = (bucket: string) => bucket
  expect(fromParameter('local-param')).toBe('local-param')

  const bucket = 'local-var'
  expect(bucket).toBe('local-var')
})
