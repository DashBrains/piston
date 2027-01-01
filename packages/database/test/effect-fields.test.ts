import { customType } from 'drizzle-orm/sqlite-core'
import { expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  type AnyField,
  type FieldEffects,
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
    async (value: Reference) => new Reference(`saved:${value.id}`),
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
      remove,
    },
  } satisfies AnyField

  class Item extends Model.fields({ title: string(), reference: field }) {}

  await d1.prepare('DROP TABLE IF EXISTS items').run()

  await d1
    .prepare(
      'CREATE TABLE items (id INTEGER PRIMARY KEY, title TEXT, reference TEXT, created_at INTEGER, updated_at INTEGER)',
    )
    .run()

  const original = new Reference('one')
  const item = new Item({ title: 'First', reference: original })
  expect(item.reference).toBe(original)
  await item.save()
  expect(item.reference).toBeInstanceOf(Reference)
  expect(item.reference?.id).toBe('saved:one')
  expect(prepare).toHaveBeenCalledOnce()

  const query = vi.spyOn(d1, 'prepare')
  const batch = vi.spyOn(d1, 'batch')

  try {
    item.reference = new Reference('saved:one')
    await item.save()
    expect(query).not.toHaveBeenCalled()
    expect(prepare).toHaveBeenCalledOnce()

    await item.update({ title: 'Changed' })
    expect(query).toHaveBeenCalledOnce()
    expect(batch).not.toHaveBeenCalled()
    expect(prepare).toHaveBeenCalledOnce()

    await item.update({ reference: new Reference('two') })
    expect(prepare).toHaveBeenCalledTimes(2)
    expect(remove).toHaveBeenCalledExactlyOnceWith(['saved:one'])
    expect((await Item.find(item.id)).reference?.id).toBe('saved:two')
  } finally {
    query.mockRestore()
    batch.mockRestore()
  }
})
