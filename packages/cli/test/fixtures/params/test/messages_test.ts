import { expect, test } from 'vitest'
import * as z from 'zod'
import { errorsOf, form, json, readParams } from './support/request.js'

function parseJson(schema: z.ZodObject, body: Record<string, unknown>) {
  return errorsOf(readParams((params) => params.parse(schema), '/', json(body)))
}

test('reports missing, null and empty non-text values as required', async () => {
  const schema = z.object({
    text: z.string(),
    count: z.number(),
    whole: z.int(),
    day: z.date(),
    flag: z.boolean(),
    role: z.enum(['draft', 'published']),
    either: z.union([z.int(), z.date()]),
  })

  const allRequired = Object.fromEntries(
    Object.keys(schema.shape).map((name) => [name, ['Required']]),
  )

  const allNull = Object.fromEntries(
    Object.keys(schema.shape).map((name) => [name, null]),
  )

  expect(await parseJson(schema, {})).toEqual(allRequired)
  expect(await parseJson(schema, allNull)).toEqual(allRequired)

  const formSchema = z.object({
    count: z.number(),
    whole: z.int(),
    day: z.date(),
    flag: z.boolean(),
  })

  expect(
    await errorsOf(
      readParams(
        (params) => params.parse(formSchema),
        '/',
        form('count=&whole=&day=&flag='),
      ),
    ),
  ).toEqual({
    count: ['Required'],
    whole: ['Required'],
    day: ['Required'],
    flag: ['Required'],
  })
})

test('shortens text length, exact length and singular messages', async () => {
  const schema = z.object({
    maxLong: z.string().max(120),
    maxOne: z.string().max(1),
    minEight: z.string().min(8),
    minEightEmpty: z.string().min(8),
    minOneEmpty: z.string().min(1),
    trimMinOne: z.string().trim().min(1),
    exactFourShort: z.string().length(4),
    exactFourLong: z.string().length(4),
    exactOne: z.string().length(1),
  })

  expect(
    await parseJson(schema, {
      maxLong: 'a'.repeat(121),
      maxOne: 'ab',
      minEight: 'short',
      minEightEmpty: '',
      minOneEmpty: '',
      trimMinOne: '   ',
      exactFourShort: 'ab',
      exactFourLong: 'abcdef',
      exactOne: '',
    }),
  ).toEqual({
    maxLong: ['Must have at most 120 characters'],
    maxOne: ['Must have at most 1 character'],
    minEight: ['Must have at least 8 characters'],
    minEightEmpty: ['Must have at least 8 characters'],
    minOneEmpty: ['Required'],
    trimMinOne: ['Required'],
    exactFourShort: ['Must have exactly 4 characters'],
    exactFourLong: ['Must have exactly 4 characters'],
    exactOne: ['Must have exactly 1 character'],
  })
})

test('shortens number, integer and date limit messages', async () => {
  const schema = z.object({
    maxNum: z.number().max(10),
    minNum: z.number().min(1),
    ltNum: z.number().lt(10),
    gtNum: z.number().gt(0),
    maxInt: z.int().max(10),
    minInt: z.int().min(1),
    step: z.number().multipleOf(5),
    beforeDay: z.date().max(new Date('2026-12-31T00:00:00Z')),
    afterDay: z.date().min(new Date('2026-01-01T00:00:00Z')),
    afterTime: z.date().min(new Date('2026-01-01T14:30:00Z')),
    beforeSeconds: z.date().max(new Date('2026-12-31T14:30:05Z')),
    strictAfter: z.date().check(z.gt(new Date('2026-01-01T00:00:00Z'))),
    strictBefore: z.date().check(z.lt(new Date('2026-12-31T00:00:00Z'))),
  })

  expect(
    await parseJson(schema, {
      maxNum: 11,
      minNum: 0,
      ltNum: 10,
      gtNum: 0,
      maxInt: 11,
      minInt: 0,
      step: 7,
      beforeDay: '2027-01-01',
      afterDay: '2025-12-31',
      afterTime: '2026-01-01T14:00:00Z',
      beforeSeconds: '2026-12-31T15:00:00Z',
      strictAfter: '2026-01-01',
      strictBefore: '2026-12-31',
    }),
  ).toEqual({
    maxNum: ['Must be at most 10'],
    minNum: ['Must be at least 1'],
    ltNum: ['Must be less than 10'],
    gtNum: ['Must be more than 0'],
    maxInt: ['Must be at most 10'],
    minInt: ['Must be at least 1'],
    step: ['Must be a multiple of 5'],
    beforeDay: ['Must be on or before 2026-12-31'],
    afterDay: ['Must be on or after 2026-01-01'],
    afterTime: ['Must be on or after 2026-01-01 14:30 UTC'],
    beforeSeconds: ['Must be on or before 2026-12-31 14:30:05 UTC'],
    strictAfter: ['Must be after 2026-01-01'],
    strictBefore: ['Must be before 2026-12-31'],
  })
})

test('shortens list, set and file size messages', async () => {
  const listSchema = z.object({
    tags: z.array(z.string()).max(3),
    one: z.array(z.string()).min(1),
    pair: z.array(z.string()).length(2),
    uniqueMax: z
      .array(z.string())
      .transform((items) => new Set(items))
      .pipe(z.set(z.string()).max(3)),
    uniqueMin: z
      .array(z.string())
      .transform((items) => new Set(items))
      .pipe(z.set(z.string()).min(1)),
  })

  expect(
    await parseJson(listSchema, {
      tags: ['a', 'b', 'c', 'd'],
      one: [],
      pair: ['a'],
      uniqueMax: ['a', 'b', 'c', 'd'],
      uniqueMin: [],
    }),
  ).toEqual({
    tags: ['Must have at most 3 items'],
    one: ['Must have at least 1 item'],
    pair: ['Must have exactly 2 items'],
    uniqueMax: ['Must have at most 3 items'],
    uniqueMin: ['Must have at least 1 item'],
  })

  const body = new FormData()
  body.append('large', new File([new Uint8Array(5_000_001)], 'large.bin'))
  body.append('small', new File(['a'], 'small.bin'))
  body.append('huge', new File(['a'], 'huge.bin'))
  body.append('empty', new File([], 'empty.bin'))
  body.append('tiny', new File([new Uint8Array(501)], 'tiny.bin'))

  const fileSchema = z.object({
    large: z.file().max(5_000_000),
    small: z.file().min(1_000),
    huge: z.file().min(1_000_000_000),
    empty: z.file().min(1),
    tiny: z.file().max(500),
  })

  const fileErrors = await errorsOf(
    readParams((params) => params.parse(fileSchema), '/', {
      method: 'POST',
      body,
    }),
  )

  expect(fileErrors).toEqual({
    large: ['Must be at most 5 MB'],
    small: ['Must be at least 1 KB'],
    huge: ['Must be at least 1 GB'],
    empty: ['Must be at least 1 byte'],
    tiny: ['Must be at most 500 bytes'],
  })
})

test.each([
  [25 * 1024, '25 KB'],
  [100 * 1024, '100 KB'],
  [1024 ** 2, '1 MB'],
  [1.5 * 1024 ** 2, '1.5 MB'],
  [5 * 1024 ** 2, '5 MB'],
  [25 * 1024 ** 2, '25 MB'],
  [100 * 1024 ** 2, '100 MB'],
  [5_000_000, '5 MB'],
  [1_235, '1235 bytes'],
])('shows a file limit of %i bytes as %s', async (limit, label) => {
  const body = new FormData()
  body.append('upload', new File(['x'], 'file'))
  const schema = z.object({ upload: z.file().min(limit) })

  expect(
    await errorsOf(
      readParams((params) => params.parse(schema), '/', {
        method: 'POST',
        body,
      }),
    ),
  ).toEqual({ upload: [`Must be at least ${label}`] })
})

test('shortens wrong types, enums, literals, formats, unions and unknown errors', async () => {
  const discriminated = z.discriminatedUnion('type', [
    z.object({ type: z.literal('open') }),
    z.object({ type: z.literal('close') }),
  ])

  const schema = z.object({
    num: z.number(),
    whole: z.int(),
    day: z.date(),
    flag: z.boolean(),
    text: z.string(),
    list: z.array(z.string()),
    status: z.enum(['draft', 'published']),
    kind: z.literal(['article', 'note']),
    fixed: z.literal('yes'),
    email: z.email(),
    site: z.url(),
    token: z.uuid(),
    code: z.string().regex(/^[A-Z]+$/),
    either: z.union([z.int(), z.date()]),
    event: discriminated,
    missingEvent: discriminated,
    check: z.string().refine(() => false),
  })

  expect(
    await parseJson(schema, {
      num: 'abc',
      whole: 1.5,
      day: 'soon',
      flag: 'yes',
      text: 42,
      list: 'not-a-list',
      status: 'gone',
      kind: 'other',
      fixed: 'no',
      email: 'not-an-email',
      site: 'not-a-url',
      token: 'not-a-uuid',
      code: 'abc',
      either: 'none',
      event: { type: 'other' },
      missingEvent: {},
      check: 'x',
    }),
  ).toEqual({
    num: ['Must be a number'],
    whole: ['Must be a whole number'],
    day: ['Must be a valid date'],
    flag: ['Must be true or false'],
    text: ['Must be text'],
    list: ['Must be a list'],
    status: ['Must be one of: draft, published'],
    kind: ['Must be one of: article, note'],
    fixed: ['Must be one of: yes'],
    email: ['Must be an email address'],
    site: ['Must be a URL'],
    token: ['Must be a valid UUID'],
    code: ['Has the wrong format'],
    either: ['Is not valid'],
    'event.type': ['Must be one of: open, close'],
    'missingEvent.type': ['Required'],
    check: ['Is not valid'],
  })
})

test('names the exact limit of a file', async () => {
  const file = new File(['x'.repeat(1000)], 'note.txt')

  for (const [limit, text] of [
    [1001, '1001 bytes'],
    [1500, '1.5 KB'],
    [5_000_000, '5 MB'],
    [5 * 1024 * 1024, '5 MB'],
  ] as const) {
    const body = new FormData()
    body.set('file', file)

    const schema = z.object({ file: z.file().min(limit) })

    expect(
      await errorsOf(
        readParams((params) => params.parse(schema), '/', {
          method: 'POST',
          body,
        }),
      ),
    ).toEqual({ file: [`Must be at least ${text}`] })
  }
})

test('asks for a choice when a select sends an empty text', async () => {
  const schema = z.object({ status: z.enum(['draft', 'published']) })

  expect(await parseJson(schema, { status: '' })).toEqual({
    status: ['Required'],
  })
})

test('keeps the message of a key', async () => {
  const key = z.string().regex(/^[a-z]+$/, 'Use lowercase letters')
  const schema = z.object({ settings: z.record(key, z.string()) })

  expect(await parseJson(schema, { settings: { BAD: 'x' } })).toEqual({
    'settings.BAD': ['Use lowercase letters'],
  })
})
