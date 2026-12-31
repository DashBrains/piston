import * as z from 'zod'
import { beforeEach, expect, test, vi } from 'vitest'
import {
  Model,
  RecordInvalid,
  RecordNotFound,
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

  await expect(item.update({ name: 'b' })).rejects.toThrow('size: Too small')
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

test('a save that waits in a check cannot bring a record back', async () => {
  const account = await Account.create({ name: 'Ada' })
  const { reached, opened } = (gate = newGate())

  // This save has nothing to write, so no query finds out.
  const saving = expect(account.save()).rejects.toThrow(RecordNotFound)
  await reached.promise
  await account.destroy()
  opened.resolve()

  await saving
  await expect(account.save()).rejects.toThrow(RecordNotFound)
})

test.each(['update', 'reload'] as const)(
  'an answer that arrives late cannot bring a record back, for %s',
  async (method) => {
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

    const changing = expect(account[method]({ name: 'Eve' })).rejects.toThrow(
      RecordNotFound,
    )

    await reached.promise
    await account.destroy()
    opened.resolve()

    await changing
    await expect(account.save()).rejects.toThrow(RecordNotFound)
  },
)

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
