import { expect, test } from 'vitest'
import * as z from 'zod'
import { errorsOf, form, json, readParams } from './support/request.js'

function multipart(...entries: readonly (readonly [string, string | File])[]) {
  const body = new FormData()
  for (const [name, value] of entries) body.append(name, value)

  return { method: 'POST', body }
}

const noFile = new File([], '')
const emptyFile = new File([], 'empty.txt')

test('a browser placeholder is absent for optional, nullish and required files', async () => {
  const input = multipart(['upload', noFile])

  for (const upload of [z.file().optional(), z.file().nullish()]) {
    expect(
      await readParams(
        (params) => params.parse(z.object({ upload })),
        '/',
        input,
      ),
    ).toEqual({})
  }

  expect(
    await errorsOf(
      readParams(
        (params) => params.parse(z.object({ upload: z.file() })),
        '/',
        input,
      ),
    ),
  ).toEqual({ upload: ['Required'] })
})

test('a list drops empty inputs and keeps chosen files in order', async () => {
  const schema = z.object({ uploads: z.array(z.file()) })
  const other = new File(['text'], 'other.txt')

  const { uploads } = await readParams(
    (params) => params.parse(schema),
    '/',
    multipart(
      ['uploads', noFile],
      ['uploads', emptyFile],
      ['uploads', noFile],
      ['uploads', other],
    ),
  )

  expect(uploads).toMatchObject([
    { name: 'empty.txt', size: 0 },
    { name: 'other.txt', size: 4 },
  ])

  const input = multipart(['uploads', noFile], ['uploads', noFile])

  expect(
    await errorsOf(readParams((params) => params.parse(schema), '/', input)),
  ).toEqual({ uploads: ['Required'] })

  expect(
    await readParams((params) => params.parse(schema.partial()), '/', input),
  ).toEqual({})
})

test('a single field uses the last chosen file even if a blank input follows it', async () => {
  const { upload } = await readParams(
    (params) => params.parse(z.object({ upload: z.file() })),
    '/',
    multipart(
      ['upload', new File(['first'], 'first.txt')],
      ['upload', emptyFile],
      ['upload', noFile],
    ),
  )

  expect(upload).toMatchObject({ name: 'empty.txt', size: 0 })
})

test('a blank input does not clear a file, and null in JSON does', async () => {
  const schema = z.object({ upload: z.file().nullish() })

  const read = (input: RequestInit) =>
    readParams((params) => params.parse(schema), '/', input)

  expect(await read(multipart(['upload', '']))).toEqual({})
  expect(await read(json({ upload: null }))).toEqual({ upload: null })
})

test('a blank input is null where a file can be null and not left out', async () => {
  expect(
    await readParams(
      (params) => params.parse(z.object({ upload: z.file().nullable() })),
      '/',
      multipart(['upload', noFile]),
    ),
  ).toEqual({ upload: null })
})

test('text and JSON values are rejected as files', async () => {
  const schema = z.object({ upload: z.file() })

  for (const input of [
    multipart(['upload', 'file.txt']),
    form('upload=file.txt'),
    json({ upload: { name: 'file.txt', size: 4 } }),
  ]) {
    expect(
      await errorsOf(readParams((params) => params.parse(schema), '/', input)),
    ).toEqual({ upload: ['Must be a file'] })
  }
})
