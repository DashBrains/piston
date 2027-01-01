import { customType } from 'drizzle-orm/sqlite-core'
import { expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  type AnyField,
  type FieldEffects,
  type FieldLocation,
  Model,
  string,
} from '../src/index.js'
import { d1 } from './d1.js'

class Reference {
  constructor(readonly id: string) {}
}

const column = customType<{ data: Reference; driverData: string }>({
  dataType: () => 'text',
  toDriver: (value) => value.id,
  fromDriver: (value) => new Reference(value),
})

it('keeps row values immutable and runs field effects only for edits to the field', async () => {
  const remove = vi.fn<FieldEffects['remove']>().mockResolvedValue(undefined)

  const prepare = vi.fn(
    async (value: Reference, _location: FieldLocation) =>
      new Reference(`saved:${value.id}`),
  )

  const field = {
    _: column(''),
    isHidden: false,
    isRequiredText: false,
    initialValue: () => null,
    toColumn: column,
    toZod: () => z.string(),
    '~effects': {
      assign: (value: unknown) =>
        typeof value === 'string' ? new Reference(value) : value,
      value: z.instanceof(Reference),
      key: (value: unknown) =>
        value instanceof Reference ? value.id : undefined,
      prepare,
      json: (value: unknown) =>
        value instanceof Reference ? { reference: value.id } : value,
      remove,
    },
  } satisfies AnyField

  class Item extends Model.fields({ title: string(), fileReference: field }) {}

  await d1.prepare('DROP TABLE IF EXISTS items').run()

  await d1
    .prepare(
      'CREATE TABLE items (id INTEGER PRIMARY KEY, title TEXT, file_reference TEXT, created_at INTEGER, updated_at INTEGER)',
    )
    .run()

  const original = new Reference('one')
  const item = new Item({ title: 'First', fileReference: original })
  expect(item.fileReference).toBe(original)
  expect(item.toJSON().fileReference).toStrictEqual({ reference: 'one' })
  expect(new Item({}).toJSON().fileReference).toBeNull()
  await item.save()
  expect(item.fileReference).toBeInstanceOf(Reference)
  expect(item.fileReference?.id).toBe('saved:one')
  expect(item.toJSON().fileReference).toStrictEqual({ reference: 'saved:one' })

  expect(prepare).toHaveBeenCalledExactlyOnceWith(original, {
    objectId: undefined,
    table: 'items',
    column: 'file_reference',
    isInTransaction: false,
  })

  const query = vi.spyOn(d1, 'prepare')
  const batch = vi.spyOn(d1, 'batch')

  try {
    item.fileReference = new Reference('saved:one')
    await item.save()
    expect(query).not.toHaveBeenCalled()
    expect(prepare).toHaveBeenCalledOnce()

    await item.update({ title: 'Changed' })
    expect(query).toHaveBeenCalledOnce()
    expect(batch).not.toHaveBeenCalled()
    expect(prepare).toHaveBeenCalledOnce()

    await item.update({ fileReference: new Reference('two') })
    expect(prepare).toHaveBeenCalledTimes(2)
    expect(remove).toHaveBeenCalledExactlyOnceWith(['saved:one'])
    expect((await Item.find(item.id)).fileReference?.id).toBe('saved:two')
  } finally {
    query.mockRestore()
    batch.mockRestore()
  }
})
