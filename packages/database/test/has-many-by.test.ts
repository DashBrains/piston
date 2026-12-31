import { beforeEach, expect, expectTypeOf, test } from 'vitest'
import { Model, belongsTo, hasMany, string } from '../src/index.js'
import { createTables } from './support/tables.js'

class Person extends Model.fields({ name: string().required() }) {
  sent = hasMany(() => Message, { by: 'sender', onDelete: 'delete' })
  received = hasMany(() => Message, { by: 'receiver', onDelete: 'delete' })
}

class Message extends Model.fields({
  text: string().required(),
  sender: belongsTo(() => Person).required(),
  receiver: belongsTo(() => Person),
}) {}

const texts = (messages: readonly Message[]) => messages.map(({ text }) => text)

beforeEach(async () => {
  await createTables({ Person, Message })
  await Person.create({ name: 'Ada' })
  await Person.create({ name: 'Eve' })
  await Person.create({ name: 'Kim' })
  await Message.create({ text: 'a', senderId: 1, receiverId: 2 })
  await Message.create({ text: 'b', senderId: 2, receiverId: 1 })
  await Message.create({ text: 'c', senderId: 1, receiverId: 1 })
  await Message.create({ text: 'd', senderId: 2, receiverId: 3 })
})

test('loads the children of each name', async () => {
  const ada = await Person.find(1)
  expect(texts(await ada.sent)).toEqual(['a', 'c'])
  expect(texts(await ada.received)).toEqual(['b', 'c'])

  const people = await Person.order('id').include('sent', 'received')
  expectTypeOf(people[0]?.sent).toEqualTypeOf<readonly Message[] | undefined>()

  expect(people.map(({ sent }) => texts(sent))).toEqual([
    ['a', 'c'],
    ['b', 'd'],
    [],
  ])

  expect(people.map(({ received }) => texts(received))).toEqual([
    ['b', 'c'],
    ['a'],
    ['d'],
  ])
})

test('deletes the children of both names with their parent', async () => {
  await (await Person.find(1)).destroy()
  expect(texts(await Message.order('id'))).toEqual(['d'])
})

test('deletes every record below through both names', async () => {
  class Step extends Model.fields({
    after: belongsTo<Step>(() => Step),
    inside: belongsTo<Step>(() => Step),
  }) {
    next = hasMany(() => Step, { by: 'after', onDelete: 'delete' })
    parts = hasMany(() => Step, { by: 'inside', onDelete: 'delete' })
  }

  await createTables({ Step })
  await Step.create({})
  await Step.create({ afterId: 1 })
  await Step.create({ insideId: 2 })
  await Step.create({ afterId: 3 })
  await Step.create({})

  await (await Step.find(1)).destroy()
  expect((await Step.order('id')).map(({ id }) => id)).toEqual([5])
})

test('rejects a field that only ends in Id', () => {
  class Payment extends Model.fields({
    stripeId: string(),
    payer: belongsTo(() => Person),
  }) {}

  hasMany(() => Payment, { by: 'payer' })
  // @ts-expect-error A payment has no parent with this name.
  hasMany(() => Payment, { by: 'stripe' })
})

test('names a parent that the child does not have', async () => {
  class Team extends Model.fields({ name: string() }) {
    // @ts-expect-error A message has no parent with this name.
    messages = hasMany(() => Message, { by: 'team' })
  }

  await createTables({ Team })
  const team = await Team.create({ name: 'A' })

  await expect(team.messages).rejects.toThrow(
    'Add team: belongsTo(() => Team) to the fields of Message.',
  )
})
