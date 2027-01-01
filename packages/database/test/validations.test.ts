import * as z from 'zod'
import { beforeEach, expect, test, vi } from 'vitest'
import {
  Model,
  RecordInvalid,
  boolean,
  datetime,
  float,
  integer,
  string,
} from '../src/index.js'
import { validationMessage } from '../src/validations/messages.js'
import * as blog from './blog/index.js'
import { createTables, recordSql } from './support/tables.js'

const { Comment, Post, User } = blog

beforeEach(async () => {
  vi.restoreAllMocks()
  await createTables(blog)
})

async function errorsOf(write: Promise<unknown>) {
  const error = await write.then(
    () => undefined,
    (reason: unknown) => reason,
  )

  if (!(error instanceof RecordInvalid)) throw error

  return error.errors
}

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
])('shows a file limit of %i bytes as %s', (maximum, label) => {
  expect(
    validationMessage({
      code: 'too_big',
      input: undefined,
      origin: 'file',
      maximum,
    }),
  ).toBe(`Must be at most ${label}`)
})

test('lists the errors of every field and writes nothing', async () => {
  const statements = recordSql()
  const values = { title: 'x', status: 'gone' as 'draft', views: -1 }

  const errors = await errorsOf(Post.create(values))

  expect(errors).toEqual({
    title: ['Must have at least 2 characters'],
    status: ['Must be one of: draft, published'],
    views: ['Must be at least 0'],
  })

  expect(statements).toEqual([])
})

test('names the model and the fields in the message', async () => {
  await expect(
    Comment.create({ body: null as never } as never),
  ).rejects.toThrow('Comment is invalid. body: Required. postId: Required.')
})

test('checks the type of each field', async () => {
  class Thing extends Model.fields({
    text: string(),
    whole: integer(),
    decimal: float(),
    flag: boolean(),
    at: datetime(),
  }) {}

  const wrong = {
    text: 1,
    whole: 1.5,
    decimal: NaN,
    flag: 1,
    at: '2026-01-01',
  } as never

  expect(await errorsOf(Thing.create(wrong))).toEqual({
    text: ['Must be text'],
    whole: ['Must be a whole number'],
    decimal: ['Must be a number'],
    flag: ['Must be true or false'],
    at: ['Must be a valid date'],
  })
})

test('keeps an edit made while a check runs', async () => {
  const user = await User.create({ name: 'Ada', email: 'ada@example.com' })
  user.email = 'EVE@example.com'
  const saving = user.save()
  user.name = 'Eve'
  await saving

  expect(user).toMatchObject({ name: 'Eve', email: 'eve@example.com' })
  expect(await User.find(user.id)).toMatchObject({ name: 'Ada' })
})

test('validates a change, and reports it on update', async () => {
  const post = await Post.create({ title: 'News' })

  expect(
    await errorsOf(post.update({ title: 'A title past the limit' })),
  ).toEqual({ title: ['Must have at most 20 characters'] })

  post.title = null as never
  expect(await errorsOf(post.save())).toEqual({ title: ['Required'] })
  expect((await Post.find(1)).title).toBe('News')
})

test('saves what a check returns', async () => {
  const user = await User.create({ name: 'Ada', email: 'Ada@Example.com' })
  expect(user.email).toBe('ada@example.com')

  const statements = recordSql()
  await user.update({ email: 'ADA@example.com' })
  expect(user.email).toBe('ada@example.com')
  expect(statements).toEqual([])
})

test('reports a duplicate for its field, on create and update', async () => {
  await User.create({ name: 'Ada', email: 'ada@example.com' })
  const other = await User.create({ name: 'Bob', email: 'bob@example.com' })
  const taken = { email: ['Already taken'] }

  expect(
    await errorsOf(User.create({ name: 'Eve', email: 'ADA@example.com' })),
  ).toEqual(taken)

  expect(await errorsOf(other.update({ email: 'ada@example.com' }))).toEqual(
    taken,
  )
})

test('reports a parent that does not exist, on create and update', async () => {
  const user = await User.create({ name: 'Ada' })
  const post = await Post.create({ title: 'News' })
  const other = await Post.create({ title: 'Other' })

  expect(
    await errorsOf(Comment.create({ body: 'Hi', postId: 99, authorId: 98 })),
  ).toEqual({ postId: ['Does not exist'], authorId: ['Does not exist'] })

  const comment = await Comment.create({
    body: 'Hi',
    postId: post.id,
    authorId: user.id,
  })

  await other.destroy()
  const statements = recordSql()

  expect(await errorsOf(comment.update({ postId: other.id }))).toEqual({
    postId: ['Does not exist'],
  })

  // The lookup runs only after the write failed, for the changed parent.
  expect(statements.map((statement) => statement.split(' ', 1)[0])).toEqual([
    'update',
    'select',
  ])
})

test('does not mistake a value for a constraint error', async () => {
  // Drizzle's own message holds the value, and this one breaks a foreign key.
  const body = 'UNIQUE constraint failed: comments.body'

  expect(await errorsOf(Comment.create({ body, postId: 99 }))).toEqual({
    postId: ['Does not exist'],
  })
})

test('runs an async check, and stops at the first check that fails', async () => {
  const second = vi.fn(() => true)

  class Code extends Model.fields({
    code: string()
      .min(2)
      .check(z.string().refine(async (value) => value !== 'used', 'Used'))
      .check(z.string().refine(second)),
  }) {}

  await createTables({ Code })

  expect(await errorsOf(Code.create({ code: 'used' }))).toEqual({
    code: ['Used'],
  })

  expect(second).not.toHaveBeenCalled()
  expect((await Code.create({ code: 'new' })).code).toBe('new')
})

test('required() refuses blank text with one message', async () => {
  class Entry extends Model.fields({
    name: string().required(),
    password: string().required().min(8),
    slug: string().check(z.string().min(3, 'Choose a longer name')).required(),
    code: string()
      .required()
      .min(2)
      .check(z.string().transform((value) => value.slice(1))),
  }) {}

  expect(
    await errorsOf(
      Entry.create({ name: '', password: ' \n', slug: '', code: 'x' }),
    ),
  ).toEqual({
    name: ['Required'],
    password: ['Required'],
    slug: ['Required'],
    code: ['Required'],
  })
})

test('required({ allowEmpty: true }) refuses null and accepts empty text', async () => {
  class Entry extends Model.fields({
    body: string().required({ allowEmpty: true }).max(3),
    note: string(),
  }) {}

  await createTables({ Entry })

  const entry = await Entry.create({ body: '', note: '' })
  expect(await Entry.find(entry.id)).toMatchObject({ body: '', note: '' })

  expect(await errorsOf(entry.update({ body: null as never }))).toEqual({
    body: ['Required'],
  })

  expect(await errorsOf(Entry.create({ body: 'long' }))).toEqual({
    body: ['Must have at most 3 characters'],
  })
})
