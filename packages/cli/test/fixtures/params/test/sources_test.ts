import { expect, test } from 'vitest'
import * as z from 'zod'
import { errorsOf, form, json, readParams } from './support/request.js'

test('a path parameter is text that finds a record', async () => {
  const author = await Author.create({ name: 'Ada' })

  const found = await readParams(
    (params) => Author.find(params.id),
    `/authors/${author.id}`,
    { route: '/authors/:id' },
  )

  expect(found.name).toBe('Ada')

  const slug = await readParams((params) => params.slug, '/a%20b', {
    route: '/:slug',
  })

  expect(slug).toBe('a b')
})

test('a name that the route does not have throws an error that names it', async () => {
  await expect(
    readParams((params) => params.postId, '/posts/1?postId=2', {
      route: '/posts/:id',
    }),
  ).rejects.toThrow('The route /posts/:id has no parameter named postId.')
})

test('the path wins over the body, and the body over the query', async () => {
  const schema = z.object({ id: z.string(), name: z.string(), page: z.int() })

  for (const body of [
    json({ id: 'body', name: 'body' }),
    form('id=body&name=body'),
  ]) {
    expect(
      await readParams(
        (params) => params.parse(schema),
        '/path?id=query&name=query&page=2',
        { route: '/:id', ...body },
      ),
    ).toEqual({ id: 'path', name: 'body', page: 2 })
  }
})

test('a multipart form sends text and files', async () => {
  const body = new FormData()
  body.append('name', 'Ada')
  body.append('photo', new File(['pixels'], 'ada.png'))

  const input = await readParams(
    (params) =>
      params.parse(z.object({ name: z.string(), photo: z.instanceof(File) })),
    '/',
    { method: 'POST', body },
  )

  expect(input.name).toBe('Ada')
  expect(await input.photo.text()).toBe('pixels')
})

test.each([
  ['broken JSON', json('{"name": "secret'), 'The body is not valid JSON'],
  ['a JSON list', json([1]), 'The JSON body must be an object'],
  ['JSON null', json('null'), 'The JSON body must be an object'],
  ['a JSON text', json('"secret"'), 'The JSON body must be an object'],
  [
    'a broken multipart form',
    {
      method: 'POST',
      headers: { 'content-type': 'multipart/form-data; boundary=x' },
      body: 'secret',
    },
    'The body is not a valid form',
  ],
  [
    'a multipart form without a boundary',
    {
      method: 'POST',
      headers: { 'content-type': 'multipart/form-data' },
      body: 'secret',
    },
    'The body is not a valid form',
  ],
])('%s is invalid input', async (_, init, message) => {
  for (const read of ['parse', 'raw'] as const) {
    const error = await readParams(
      (params) => (read === 'raw' ? params.raw() : params.parse(z.object({}))),
      '/',
      init,
    ).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(InvalidInput)
    expect(error).toMatchObject({ errors: { base: [message] } })
    expect((error as Error).cause).toBeUndefined()
    expect(String(error)).not.toContain('secret')
  }
})

test('a request without a body has no body values', async () => {
  const schema = z.object({ name: z.string().default('nobody') })

  for (const init of [{}, { method: 'POST' }, json('')]) {
    expect(
      await readParams((params) => params.parse(schema), '/', init),
    ).toEqual({ name: 'nobody' })
  }
})

test('a body that fails to arrive is not invalid input', async () => {
  for (const type of ['application/json', 'multipart/form-data; boundary=x']) {
    const body = new ReadableStream({
      start: (stream) => stream.error(new Error('Connection lost')),
    })

    await expect(
      readParams((params) => params.raw(), '/', {
        method: 'POST',
        headers: { 'content-type': type },
        body,
      }),
    ).rejects.toThrow('Connection lost')
  }
})

test('the body can be read twice, also after a clone', async () => {
  const schema = z.object({ name: z.string() })

  const input = await readParams(
    async (params, c) => {
      await c.req.raw.clone().formData()

      return [await params.parse(schema), await params.raw()]
    },
    '/',
    form('name=Ada&_method=patch'),
  )

  expect(input).toEqual([{ name: 'Ada' }, { name: 'Ada', _method: 'patch' }])
})

test('raw() returns what the request sent', async () => {
  const read = (path: string, init?: RequestInit) =>
    readParams((params) => params.raw(), path, { route: '/:id', ...init })

  expect(await read('/7?tag=a&tag=b&page=1', form('done=on&empty='))).toEqual({
    id: '7',
    tag: ['a', 'b'],
    page: '1',
    done: 'on',
    empty: '',
  })

  expect(await read('/7', json({ id: 8, done: true, at: null }))).toEqual({
    id: '7',
    done: true,
    at: null,
  })
})

test('the name __proto__ changes no object', async () => {
  for (const [path, init] of [
    ['/?__proto__=x&constructor=y&name=Ada', {}],
    ['/', form('__proto__=x&__proto__=z&constructor=y&name=Ada')],
    ['/', json('{"__proto__":{"admin":true},"constructor":"y","name":"Ada"}')],
  ] as const) {
    const raw = await readParams((params) => params.raw(), path, init)

    expect(Object.keys(raw).sort()).toEqual(['constructor', 'name'])
    expect(Object.assign({}, raw)).not.toHaveProperty('admin')

    expect(
      await readParams(
        (params) => params.parse(z.object({ name: z.string() })),
        path,
        init,
      ),
    ).toEqual({ name: 'Ada' })
  }

  expect(({} as { admin?: boolean }).admin).toBeUndefined()
})

test('errors of every field come together, and nested ones have a path', async () => {
  const schema = z
    .object({
      name: z.string(),
      address: z.object({ city: z.string() }),
      tags: z.array(z.string().max(3)),
      from: z.int(),
      to: z.int(),
    })
    .refine(({ from, to }) => from < to, 'Must end after it starts')

  expect(
    await errorsOf(
      readParams(
        (params) => params.parse(schema),
        '/',
        json({ address: {}, tags: ['a', 'secret'], from: 1, to: 2 }),
      ),
    ),
  ).toEqual({
    name: ['Invalid input: expected string, received undefined'],
    'address.city': ['Invalid input: expected string, received undefined'],
    'tags.1': ['Too big: expected string to have <=3 characters'],
  })

  const error = await readParams(
    (params) => params.parse(schema),
    '/',
    json({ name: 'a', address: { city: 'b' }, tags: [], from: 2, to: 1 }),
  ).catch((reason: unknown) => reason)

  expect(error).toMatchObject({
    name: 'InvalidInput',
    message: 'The input is invalid. base: Must end after it starts.',
    errors: { base: ['Must end after it starts'] },
  })
})

test('names that the schema does not have are dropped', async () => {
  const strict = z.strictObject({ name: z.string() })
  const loose = z.looseObject({ name: z.string() })

  for (const schema of [strict, loose]) {
    expect(
      await readParams(
        (params) => params.parse(schema),
        '/?extra=1',
        json({ name: 'Ada', admin: true }),
      ),
    ).toEqual({ name: 'Ada' })
  }
})

test('names that every object inherits are not input', async () => {
  await expect(readParams((params) => params.constructor)).rejects.toThrow(
    'has no parameter named constructor',
  )

  const text = readParams((params) => params.toString, '/alice', {
    route: '/:toString',
  })

  expect(await text).toBe('alice')

  const input = await readParams((params) =>
    params.parse(z.object({ constructor: z.string().optional() })),
  )

  expect(Object.keys(input)).toEqual([])
})
