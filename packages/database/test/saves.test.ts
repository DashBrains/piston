import * as z from 'zod'
import { beforeEach, expect, test, vi } from 'vitest'
import {
  Model,
  RecordInvalid,
  RecordNotFound,
  datetime,
  integer,
  string,
} from '../src/index.js'
import { d1 } from './d1.js'
import { createTables, recordSql } from './support/tables.js'

interface Gate {
  readonly reached: PromiseWithResolvers<void>
  readonly opened: PromiseWithResolvers<void>
}

let gate: Gate | undefined

function newGate(): Gate {
  return { reached: Promise.withResolvers(), opened: Promise.withResolvers() }
}

/** Makes a check wait, if the test has set a gate. */
async function pass(): Promise<boolean> {
  gate?.reached.resolve()
  await gate?.opened.promise

  return true
}

class Account extends Model.fields({
  name: string().unique().check(z.string().refine(pass)),
  password: string().check(z.string().transform((text) => `hash(${text})`)),
}) {}

beforeEach(async () => {
  vi.restoreAllMocks()
  gate = undefined
  await createTables({ Account })
})

test('changes only the fields that were edited', async () => {
  const account = await Account.create({ name: 'Ada', password: 'x' })
  expect(account.password).toBe('hash(x)')

  await account.update({ name: 'Eve' })
  expect(account.password).toBe('hash(x)')

  const found = await Account.find(account.id)
  await found.save()
  found.name = 'Kim'
  await found.save()
  expect((await Account.find(account.id)).password).toBe('hash(x)')

  await found.update({ password: 'y' })
  expect((await Account.find(account.id)).password).toBe('hash(y)')
})

test('still checks the fields that were not edited', async () => {
  class Item extends Model.fields({ name: string(), size: integer() }) {}
  class Strict extends Model.fields({
    name: string(),
    size: integer().min(5),
  }) {
    static override readonly tableName = 'items'
  }

  await createTables({ Item })
  await Item.create({ name: 'a', size: 1 })
  const item = await Strict.find(1)

  await expect(item.update({ name: 'b' })).rejects.toThrow(
    'size: Must be at least 5',
  )
})

test('rejects what a check returns when the field cannot hold it', async () => {
  class Half extends Model.fields({
    views: integer()
      .max(10)
      .check(z.number().transform((views) => views / 2)),
    title: string()
      .max(5)
      .check(z.string().transform((title) => `${title}!`)),
  }) {}

  await createTables({ Half })

  const error = await Half.create({ views: 1, title: 'abcde' }).catch(
    (reason: unknown) => reason,
  )

  expect(error).toBeInstanceOf(RecordInvalid)

  expect(Object.keys((error as RecordInvalid).errors)).toEqual([
    'views',
    'title',
  ])

  expect((await Half.create({ views: 4, title: 'abc' })).views).toBe(2)
})

test('applies a limit to what a check returns', async () => {
  class Tag extends Model.fields({
    name: string().max(5).check(z.string().trim()),
  }) {}

  await createTables({ Tag })
  expect((await Tag.create({ name: '  abc  ' })).name).toBe('abc')

  await expect(Tag.create({ name: 'abcdef' })).rejects.toThrow(
    'name: Must have at most 5 characters',
  )
})

test('rejects a required field that is undefined on a saved record', async () => {
  class Item extends Model.fields({ name: string().required() }) {}
  await createTables({ Item })
  const item = await Item.create({ name: 'a' })

  Reflect.set(item, 'name', undefined)
  await expect(item.save()).rejects.toThrow('name: Required')
})

test('a record is destroyed only after the save that waits in a check', async () => {
  const account = await Account.create({ name: 'Ada' })
  const { reached, opened } = (gate = newGate())

  account.name = 'Eve'
  const saving = account.save()
  await reached.promise
  const destroying = account.destroy()
  opened.resolve()

  await saving
  await destroying
  expect(await Account.count()).toBe(0)
  await expect(account.save()).rejects.toThrow(RecordNotFound)
})

test('a reload during a save does not undo it', async () => {
  const account = await Account.create({ name: 'Ada' })
  const { reached, opened } = (gate = newGate())

  account.name = 'Eve'
  const saving = account.save()
  await reached.promise
  const reloading = account.reload()
  opened.resolve()

  await Promise.all([saving, reloading])
  await account.save()
  expect(account.name).toBe('Eve')
  expect((await Account.find(account.id)).name).toBe('Eve')
})

test('an answer that arrives late does not undo a later call', async () => {
  const account = await Account.create({ name: 'Ada' })
  const { reached, opened } = newGate()
  const statement = Object.getPrototypeOf(d1.prepare('select 1').bind())
  const { raw } = statement

  vi.spyOn(statement, 'raw').mockImplementationOnce(async function (
    this: D1PreparedStatement,
    ...options: unknown[]
  ) {
    const rows = await raw.apply(this, options)
    reached.resolve()
    await opened.promise

    return rows
  })

  const reloading = account.reload()
  await reached.promise
  const updating = account.update({ name: 'Eve' })
  opened.resolve()

  await Promise.all([reloading, updating])
  expect(account.name).toBe('Eve')
  expect((await Account.find(account.id)).name).toBe('Eve')
  await account.destroy()
  await expect(account.reload()).rejects.toThrow(RecordNotFound)
})

test('a later edit survives an update that waits', async () => {
  const account = await Account.create({ name: 'Ada' })
  const saving = account.save()
  const updating = account.update({ name: 'Eve' })
  account.name = 'Kim'

  await Promise.all([saving, updating, account.save()])
  expect(account.name).toBe('Kim')
  expect((await Account.find(account.id)).name).toBe('Kim')
})

test('a reload discards only the edits made before it', async () => {
  const account = await Account.create({ name: 'Ada', password: 'x' })
  account.name = 'Eve'
  account.password = 'y'

  const saving = account.save()
  account.password = 'dropped'
  const reloading = account.reload()
  account.name = 'Kim'

  await Promise.all([saving, reloading, account.save()])
  expect(account).toMatchObject({ name: 'Kim', password: 'hash(y)' })

  expect(await Account.find(account.id)).toMatchObject({
    name: 'Kim',
    password: 'hash(y)',
  })
})

test('a check that changes a date in place counts as its output', async () => {
  class Event extends Model.fields({
    name: string(),
    startsAt: datetime().check(
      z.date().transform((date) => {
        date.setUTCDate(date.getUTCDate() + 1)

        return date
      }),
    ),
  }) {}

  await createTables({ Event })
  const startsAt = new Date('2026-01-01T00:00:00Z')
  const event = await Event.create({ name: 'a', startsAt })
  expect(event.startsAt).toEqual(new Date('2026-01-02T00:00:00Z'))

  await event.update({ name: 'b' })

  expect((await Event.find(event.id)).startsAt).toEqual(
    new Date('2026-01-02T00:00:00Z'),
  )
})

test('inserts a new record once when it is saved twice', async () => {
  const account = new Account({ name: 'Ada', password: 'x' })
  const statements = recordSql()

  const first = account.save()
  account.name = 'Eve'
  await Promise.all([first, account.save(), account.save()])

  expect(statements.map((sql) => sql.split(' ')[0])).toEqual([
    'insert',
    'update',
  ])

  expect((await Account.order('id')).map((row) => ({ ...row }))).toMatchObject([
    { id: account.id, name: 'Eve', password: 'hash(x)' },
  ])
})

test('saves again after a save that failed', async () => {
  await Account.create({ name: 'Ada' })
  const account = new Account({ name: 'Ada' })

  const first = account.save()
  account.name = 'Eve'
  const second = account.save()

  await expect(first).rejects.toThrow('name: Already taken')
  await second
  expect(await Account.count()).toBe(2)
})

test('a failing save keeps the caller in its async stack trace', async () => {
  await Account.create({ name: 'Ada' })

  async function seedDuplicateAccount(): Promise<void> {
    await Account.create({ name: 'Ada' })
  }

  const error = await seedDuplicateAccount().catch((reason: unknown) => reason)

  expect(error).toBeInstanceOf(RecordInvalid)
  expect((error as RecordInvalid).stack).toContain('seedDuplicateAccount')
})
