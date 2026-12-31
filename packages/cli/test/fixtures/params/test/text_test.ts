import { expect, test } from 'vitest'
import * as z from 'zod'
import { errorsOf, form, json, readParams } from './support/request.js'

/** Reads one field from a query, in which every value is text. */
async function fromText(type: z.ZodType, ...texts: string[]) {
  const query = new URLSearchParams(texts.map((text) => ['field', text]))
  const schema = z.object({ field: type })

  return readParams((params) => params.parse(schema), `/?${query}`)
}

async function fromJson(type: z.ZodType, value: unknown) {
  const schema = z.object({ field: type })

  return readParams(
    (params) => params.parse(schema),
    '/',
    json({ field: value }),
  )
}

test.each([
  [z.boolean(), 'on', true],
  [z.boolean(), 'true', true],
  [z.boolean(), '1', true],
  [z.boolean(), 'off', false],
  [z.boolean(), 'false', false],
  [z.boolean(), '0', false],
  [z.number(), '42', 42],
  [z.number(), '-1.5', -1.5],
  [z.number(), '.5', 0.5],
  [z.number(), '1e3', 1000],
  [z.int(), '0', 0],
  [z.string(), '42', '42'],
  [z.string(), '', ''],
  [z.date(), '2026-12-30', new Date('2026-12-30T00:00:00Z')],
  [z.date(), '2026-12-30T10:30', new Date('2026-12-30T10:30:00Z')],
  [z.date(), '2026-12-30T10:30:15.5Z', new Date('2026-12-30T10:30:15.500Z')],
  [z.date(), '2026-12-30T10:30:00-05:00', new Date('2026-12-30T15:30:00Z')],
])('%s reads %s', async (type, text, value) => {
  expect(await fromText(type, text)).toEqual({ field: value })
})

test.each([
  [z.boolean(), 'yes'],
  [z.boolean(), ''],
  [z.number(), ''],
  [z.number(), ' '],
  [z.number(), '12px'],
  [z.number(), '0x10'],
  [z.number(), 'Infinity'],
  [z.number(), '1e999'],
  [z.int(), '1.5'],
  [z.int(), '9007199254740993'],
  [z.date(), ''],
  [z.date(), '1'],
  [z.date(), 'tomorrow'],
  [z.date(), '2026-02-30'],
  [z.date(), '2026-13-01'],
  [z.date(), '2026-12-30T25:00'],
])('%s reports %s', async (type, text) => {
  expect(await errorsOf(fromText(type, text))).toEqual({
    field: [expect.any(String)],
  })
})

test('form fields are text too', async () => {
  const schema = z.object({ count: z.number(), done: z.boolean() })

  expect(
    await readParams(
      (params) => params.parse(schema),
      '/',
      form('count=2&done=on'),
    ),
  ).toEqual({ count: 2, done: true })
})

test('a repeated name becomes a list', async () => {
  const numbers = z.array(z.number())

  expect(await fromText(numbers, '1', '2')).toEqual({ field: [1, 2] })
  expect(await fromText(numbers, '1')).toEqual({ field: [1] })
  expect(await fromText(numbers.optional(), '')).toEqual({})

  expect(await errorsOf(fromText(numbers, '1', 'x'))).toEqual({
    'field.1': [expect.any(String)],
  })
})

test('the last value wins when the field takes one', async () => {
  // A hidden field before a checkbox sends 0 when it is not ticked.
  expect(await fromText(z.boolean(), '0', '1')).toEqual({ field: true })
  expect(await fromText(z.string(), 'a', 'b')).toEqual({ field: 'b' })
  expect(await fromText(z.unknown(), 'a', 'b')).toEqual({ field: ['a', 'b'] })
})

test('empty text is null for a nullable field and leaves out an optional one', async () => {
  for (const type of [
    z.string().nullable(),
    z.int().nullish(),
    z.date().optional().nullable(),
    z.string().nullable().default('x'),
    z.string().nullable().readonly(),
    z.lazy(() => z.string().nullable()),
    z.union([z.string(), z.null()]),
    z.nonoptional(z.string().nullish()),
  ]) {
    expect(await fromText(type, '')).toEqual({ field: null })
  }

  for (const type of [
    z.string().optional(),
    z.int().optional(),
    z.union([z.int().optional(), z.date()]),
  ]) {
    expect(Object.keys(await fromText(type, ''))).toEqual([])
  }

  expect(await fromText(z.int().default(10), '')).toEqual({ field: 10 })
  expect(await fromText(z.int().prefault(10), '')).toEqual({ field: 10 })
  expect(await fromText(z.string().exactOptional(), '')).toEqual({ field: '' })

  expect(await fromText(z.nonoptional(z.string().optional()), '')).toEqual({
    field: '',
  })
})

test('a wrapped type is converted as the type inside', async () => {
  for (const type of [
    z.int().optional(),
    z.int().nullable(),
    z.int().default(1),
    z.int().prefault(1),
    z.int().catch(1),
    z.int().readonly(),
    z.int().brand('Count'),
    z.int().refine((value) => value > 1),
    z.nonoptional(z.int().optional()),
    z.lazy(() => z.int()),
    z.int().nullable().optional().default(1),
  ]) {
    expect(await fromText(type, '42')).toEqual({ field: 42 })
  }
})

test('a pipe and a transform receive the type that they start with', async () => {
  expect(
    await fromText(
      z.int().transform((value) => value * 2),
      '21',
    ),
  ).toEqual({ field: 42 })

  expect(await fromText(z.int().pipe(z.number().min(1)), '42')).toEqual({
    field: 42,
  })

  expect(
    await fromText(
      z.string().transform((text) => text.length),
      '42',
    ),
  ).toEqual({ field: 2 })

  expect(await fromText(z.stringbool(), 'yes')).toEqual({ field: true })

  expect(
    await fromText(
      z.preprocess((value) => [value], z.array(z.string())),
      '42',
    ),
  ).toEqual({ field: ['42'] })
})

test('an enum and a literal find the member that the text names', async () => {
  const level = z.enum({ Low: 1, High: 2 })

  expect(await fromText(z.enum(['1', '2']), '1')).toEqual({ field: '1' })
  expect(await fromText(level, '2')).toEqual({ field: 2 })
  expect(await fromText(z.literal(42), '42')).toEqual({ field: 42 })
  expect(await fromText(z.literal(true), 'on')).toEqual({ field: true })
  expect(await fromText(z.literal(false), '0')).toEqual({ field: false })

  expect(await errorsOf(fromText(level, '3'))).toEqual({
    field: [expect.any(String)],
  })
})

test('a union takes its first member that accepts the text', async () => {
  expect(await fromText(z.union([z.int(), z.string()]), '42')).toEqual({
    field: 42,
  })

  expect(await fromText(z.union([z.int(), z.string()]), 'x')).toEqual({
    field: 'x',
  })

  expect(await fromText(z.union([z.string(), z.int()]), '42')).toEqual({
    field: '42',
  })

  expect(
    await fromText(z.union([z.int().max(9), z.literal('auto')]), 'auto'),
  ).toEqual({ field: 'auto' })

  const oneOrMore = z.union([z.string(), z.array(z.string())])

  expect(await fromText(oneOrMore, 'a')).toEqual({ field: 'a' })
  expect(await fromText(oneOrMore, 'a', 'b')).toEqual({ field: ['a', 'b'] })

  expect(await errorsOf(fromText(z.union([z.int(), z.date()]), 'x'))).toEqual({
    field: ['Invalid input'],
  })

  // The check of a member can wait for an answer.
  const later = z.int().refine((value) => Promise.resolve(value > 9))

  expect(await fromText(z.union([later, z.string()]), '1')).toEqual({
    field: '1',
  })
})

test('JSON keeps its types', async () => {
  for (const [type, value] of [
    [z.number(), '42'],
    [z.boolean(), 'true'],
    [z.boolean(), 1],
    [z.array(z.string()), 'a'],
    [z.string().nullable(), 42],
    [z.literal(42), '42'],
    [z.int().optional(), ''],
  ] as const) {
    expect(await errorsOf(fromJson(type, value))).toEqual({
      field: [expect.any(String)],
    })
  }

  expect(await fromJson(z.string().nullish(), '')).toEqual({ field: '' })
  expect(await fromJson(z.string().optional(), 'a')).toEqual({ field: 'a' })
})

test('a date in JSON is converted at any depth', async () => {
  const at = '2026-12-30T10:30:00.000Z'
  const date = new Date(at)

  expect(await fromJson(z.date(), at)).toEqual({ field: date })
  expect(await fromJson(z.date().nullable(), null)).toEqual({ field: null })

  expect(
    await fromJson(z.object({ days: z.array(z.date()), note: z.string() }), {
      days: [at],
      note: at,
    }),
  ).toEqual({ field: { days: [date], note: at } })

  expect(await fromJson(z.union([z.int(), z.date()]), at)).toEqual({
    field: date,
  })

  expect(await errorsOf(fromJson(z.date(), 1767090600000))).toEqual({
    field: [expect.any(String)],
  })

  expect(
    await errorsOf(fromJson(z.object({ at: z.date() }), { at: 'soon' })),
  ).toEqual({ 'field.at': [expect.any(String)] })
})

test('a discriminated union converts the member that its field names', async () => {
  const at = '2026-12-30T10:30:00.000Z'

  const type = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('event'), at: z.date(), seats: z.int() }),
    z.object({ kind: z.literal('note'), at: z.string() }),
  ])

  expect(await fromJson(type, { kind: 'event', at, seats: 2 })).toEqual({
    field: { kind: 'event', at: new Date(at), seats: 2 },
  })

  expect(await fromJson(type, { kind: 'note', at })).toEqual({
    field: { kind: 'note', at },
  })

  // The date is right, so only the seats are wrong.
  expect(await errorsOf(fromJson(type, { kind: 'event', at }))).toEqual({
    'field.seats': [expect.any(String)],
  })

  expect(await errorsOf(fromJson(type, { kind: 'other' }))).toEqual({
    'field.kind': [expect.any(String)],
  })
})

test('a recursive type reads deep JSON', async () => {
  let deep: unknown = 'end'
  for (let level = 0; level < 500; level++) deep = [deep]

  expect(await fromJson(z.json(), deep)).toEqual({ field: deep })
})
