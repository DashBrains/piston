import { beforeEach, expect, test, vi } from 'vitest'
import {
  Model,
  belongsTo,
  boolean,
  datetime,
  integer,
  string,
} from '../src/index.js'
import { createTables } from './support/tables.js'

const nextCode = vi.fn(() => 'generated')
const openedAt = new Date(5000)

class Shop extends Model.fields({ name: string() }) {}

class Order extends Model.fields({
  label: string().required(),
  code: string().default(nextCode),
  status: string().default('open'),
  paid: boolean().default(false),
  openedAt: datetime().default(openedAt),
  total: integer(),
  shop: belongsTo(() => Shop),
}) {
  summary = `${this.status} ${this.total}`
}

beforeEach(async () => {
  nextCode.mockClear()
  await createTables({ Order, Shop })
})

test('a new record has its defaults, and null in its empty fields', () => {
  const order = new Order({ label: 'One' })

  expect(order).toMatchObject({
    code: 'generated',
    status: 'open',
    paid: false,
    openedAt,
    total: null,
    shopId: null,
    summary: 'open null',
  })

  expect([order.id, order.createdAt, order.updatedAt]).toEqual([
    undefined,
    undefined,
    undefined,
  ])
})

test('a default function runs once for each new record', async () => {
  const order = new Order({ label: 'One' })
  await order.save()
  await order.update({ total: 2 })
  expect(nextCode).toHaveBeenCalledOnce()
  expect((await Order.find(order.id)).code).toBe('generated')
})

test('given values and loaded rows do not run default functions', async () => {
  const { id } = await Order.create({ label: 'One', code: 'given' })
  await Order.find(id)
  await Order.where({ id })

  expect(nextCode).not.toHaveBeenCalled()
})

test('changing the date of one record leaves the default alone', () => {
  new Order({ label: 'One' }).openedAt.setTime(1)

  expect(new Order({ label: 'Two' }).openedAt).toEqual(new Date(5000))
})
