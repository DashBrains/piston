import { expect, test } from 'vitest'
import * as z from 'zod'
import { errorsOf, json, readParams } from './support/request.js'

class Entry extends ApplicationModel.fields({
  name: string().required().min(1),
  password: string().required().min(8),
  title: string().required().max(20),
  slug: string().required().check(z.string().min(3, 'Choose a longer name')),
  email: string().required().check(z.email().toLowerCase()),
  status: string()
    .required()
    .check(z.enum(['draft', 'published'])),
  views: integer().required().min(1).max(10),
  rating: integer().required(),
  score: float().required(),
  featured: boolean().required(),
  publishedAt: datetime()
    .required()
    .check(z.date().min(new Date('2026-01-01T00:00:00Z'))),
}) {}

const entrySchema = z.object({
  name: z.string().min(1),
  password: z.string().min(8),
  title: z.string().max(20),
  slug: z.string().min(3, 'Choose a longer name'),
  email: z.email().toLowerCase(),
  status: z.enum(['draft', 'published']),
  views: z.int().min(1).max(10),
  rating: z.int(),
  score: z.number(),
  featured: z.boolean(),
  publishedAt: z.date().min(new Date('2026-01-01T00:00:00Z')),
})

const entryFields = [
  'name',
  'password',
  'title',
  'slug',
  'email',
  'status',
  'views',
  'rating',
  'score',
  'featured',
  'publishedAt',
] as const

async function saveErrorsOf(write: Promise<unknown>) {
  const error = await write.then(
    () => undefined,
    (reason: unknown) => reason,
  )

  if (!(error instanceof RecordInvalid)) {
    throw error ?? new Error('It is valid.')
  }

  return error.errors
}

test('parse, permit and save return the same messages for the same failures', async () => {
  const invalid = {
    name: '',
    password: '',
    title: 'a'.repeat(21),
    slug: 'ab',
    email: 'ada',
    status: 'gone',
    views: 0,
    rating: 1.5,
    score: 'many',
    featured: 'yes',
    publishedAt: '2025-12-31',
  }

  const parseErrors = await errorsOf(
    readParams((params) => params.parse(entrySchema), '/', json(invalid)),
  )

  const permitErrors = await errorsOf(
    readParams(
      (params) => params.permit(Entry, ...entryFields),
      '/',
      json(invalid),
    ),
  )

  const saveErrors = await saveErrorsOf(
    Entry.create({
      ...invalid,
      publishedAt: new Date('2025-12-31T00:00:00Z'),
    } as never),
  )

  expect(parseErrors).toEqual({
    name: ['Required'],
    password: ['Must have at least 8 characters'],
    title: ['Must have at most 20 characters'],
    slug: ['Choose a longer name'],
    email: ['Must be an email address'],
    status: ['Must be one of: draft, published'],
    views: ['Must be at least 1'],
    rating: ['Must be a whole number'],
    score: ['Must be a number'],
    featured: ['Must be true or false'],
    publishedAt: ['Must be on or after 2026-01-01'],
  })

  expect(permitErrors).toEqual(parseErrors)
  expect(saveErrors).toEqual(parseErrors)
})

test('parse, permit and save agree on missing fields and empty custom checks', async () => {
  const missingParse = await errorsOf(
    readParams((params) => params.parse(entrySchema), '/', json({})),
  )

  const missingPermit = await errorsOf(
    readParams((params) => params.permit(Entry, ...entryFields), '/', json({})),
  )

  const missingSave = await saveErrorsOf(Entry.create({} as never))

  expect(missingPermit).toEqual(missingParse)
  expect(missingSave).toEqual(missingParse)

  // Empty text on a custom min(3) check keeps the custom message in all three.
  const emptySlug = { slug: '' }

  const slugSchema = z.object({
    slug: z.string().min(3, 'Choose a longer name'),
  })

  const parseSlug = await errorsOf(
    readParams((params) => params.parse(slugSchema), '/', json(emptySlug)),
  )

  const permitSlug = await errorsOf(
    readParams((params) => params.permit(Entry, 'slug'), '/', json(emptySlug)),
  )

  const saveSlug = (await saveErrorsOf(
    Entry.create(emptySlug as never),
  )) as Record<string, readonly string[]>

  expect(parseSlug).toEqual({ slug: ['Choose a longer name'] })
  expect(permitSlug).toEqual(parseSlug)
  expect(saveSlug.slug).toEqual(['Choose a longer name'])
})

test('parse, permit and save transform check(z.email().toLowerCase()) the same way', async () => {
  const author = await Author.create({ name: 'Ada' })

  const parsed = await readParams(
    (params) => params.parse(z.object({ email: z.email().toLowerCase() })),
    '/',
    json({ email: 'Ada@Example.com' }),
  )

  const permitted = await readParams(
    (params) => params.permit(Post, 'title', 'email', 'authorId'),
    '/',
    json({ title: 'Hi', email: 'Ada@Example.com', authorId: author.id }),
  )

  const saved = await Post.create({
    title: 'Hi',
    email: 'Ada@Example.com',
    authorId: author.id,
  })

  expect(parsed.email).toBe('ada@example.com')
  expect(permitted.email).toBe('ada@example.com')
  expect(saved.email).toBe('ada@example.com')
})

test('lets custom messages win and leaves Zod global config unchanged', async () => {
  const schema = z.object({
    name: z.string().min(3, 'Choose a longer name'),
    title: z.string().min(1, 'Cannot be blank'),
    nested: z.object({ email: z.email('Enter a real email') }),
    either: z.union([z.int(), z.date()], 'Give a count or a date'),
    code: z.string().refine(() => false, 'Already used'),
  })

  expect(
    await errorsOf(
      readParams(
        (params) => params.parse(schema),
        '/',
        json({
          name: 'ab',
          title: '',
          nested: { email: 'bad' },
          either: 'x',
          code: 'abc',
        }),
      ),
    ),
  ).toEqual({
    name: ['Choose a longer name'],
    title: ['Cannot be blank'],
    'nested.email': ['Enter a real email'],
    either: ['Give a count or a date'],
    code: ['Already used'],
  })

  const direct = z.string().min(8).safeParse('abc')

  expect(direct).toMatchObject({
    success: false,
    error: {
      issues: [
        { message: 'Too small: expected string to have >=8 characters' },
      ],
    },
  })
})
