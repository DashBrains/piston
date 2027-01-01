import {
  MigrationFailed,
  RecordInvalid,
  RecordNotFound,
} from '@pistonjs/database'
import { env, exports, withExports } from 'cloudflare:workers'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Counter } from './counter.js'
import {
  RegistryBroken,
  RegistryOutlet,
  RegistryStore,
} from './registry-store.js'

import { expectEmpty, resetRegistry } from './registry-storage.js'
import {
  durableObjectStub,
  exportDurableObject,
} from '@pistonjs/objects/worker'
import { RegisteredObject } from '@pistonjs/objects/registry'
import { DurableObject } from '@pistonjs/objects'

const old = new Date('2026-01-01T00:00:00Z')

beforeEach(resetRegistry)

afterEach(() => vi.restoreAllMocks())

const lookup = (domain: string) => ({ domain, market: 'CA' })
const findStore = (domain: string) => RegistryStore.findBy(lookup(domain))
const createStore = (domain: string) => RegistryStore.create(lookup(domain))

async function listedIds(): Promise<string[]> {
  const ids: string[] = []
  for await (const { id } of RegistryStore.all()) ids.push(id)

  return ids
}

async function staleRow(
  state: 'pending' | 'deleting',
  domain: string,
): Promise<string> {
  const { id } = await createStore(domain)
  await RegistryStore.get(id).add(domain)

  await env.DB.prepare(
    'UPDATE registered_objects SET state = ?, updated_at = ? WHERE uuid = ?',
  )
    .bind(state, old.getTime(), id)
    .run()

  return id
}

test('creates, reads, lists, renames and destroys registered objects with separate tables', async () => {
  const left = await createStore('left.example')
  const right = await createStore('right.example')
  const outlet = await RegistryOutlet.create()

  expect(left.id).toMatch(/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/)
  expect(left.id).not.toBe(right.id)
  expect(left.lookup).toEqual(lookup('left.example'))
  expect(await left.currentId()).toBe(left.id)
  expect(outlet.lookup).toEqual({})
  expect((await RegistryOutlet.create()).id).not.toBe(outlet.id)
  expect(await RegistryOutlet.find(outlet.id)).toMatchObject({ id: outlet.id })

  expect(await left.add('left')).toMatchObject({ id: 1, title: 'left' })
  expect(await right.add('right')).toMatchObject({ id: 1, title: 'right' })
  await outlet.addToStore('left.example', 'left from outlet')

  expect(await findStore('left.example')).toMatchObject({ id: left.id })
  expect(await RegistryStore.find(right.id)).toMatchObject({ id: right.id })
  expect(RegistryStore.get(left.id)).toHaveProperty('id', left.id)
  expect(RegistryStore.get(left.id)).not.toHaveProperty('lookup')

  expect(await RegistryStore.get(left.id).titles()).toEqual([
    'left',
    'left from outlet',
  ])

  expect(await right.titles()).toEqual(['right'])

  const renamed = await left.rename(lookup('new.example'))
  expect(left.lookup).toEqual(lookup('left.example'))
  expect(renamed.lookup).toEqual(lookup('new.example'))
  expect(renamed.id).toBe(left.id)
  expect(await renamed.currentId()).toBe(left.id)
  expect(await renamed.titles()).toEqual(['left', 'left from outlet'])
  expect((await findStore('new.example')).id).toBe(left.id)
  await expect(findStore('left.example')).rejects.toBeInstanceOf(RecordNotFound)
  expect((await createStore('left.example')).id).not.toBe(left.id)
  expect((await listedIds()).slice(0, 2)).toEqual([left.id, right.id])

  const row = await RegisteredObject.where({ uuid: left.id }).first()
  expect(row?.state).toBe('ready')

  expect(row?.lookup).toBe(
    JSON.stringify({ domain: 'new.example', market: 'CA' }),
  )

  await left.destroy()
  await left.destroy()
  expect(await RegisteredObject.where({ uuid: left.id }).first()).toBeNull()

  await expect(RegistryStore.find(left.id)).rejects.toBeInstanceOf(
    RecordNotFound,
  )

  await expect(findStore('new.example')).rejects.toBeInstanceOf(RecordNotFound)
  await expect(renamed.titles()).rejects.toBeInstanceOf(RecordNotFound)
  await expectEmpty(durableObjectStub(RegistryStore, left.id))
})

test('uses the whole lookup as a unique key and validates fields before writing', async () => {
  const first = await createStore('example.test')

  const other = await RegistryStore.create({
    domain: 'example.test',
    market: 'US',
  })

  expect(first.id).not.toBe(other.id)

  const errors = { domain: ['Already taken'], market: ['Already taken'] }

  await expect(createStore('example.test')).rejects.toMatchObject({
    name: 'RecordInvalid',
    errors,
  })

  const available = await createStore('available.test')

  const renameError = await available
    .rename(lookup('example.test'))
    .catch((error: unknown) => error)

  expect(renameError).toBeInstanceOf(RecordInvalid)
  expect(renameError).toMatchObject({ errors })

  expect((await findStore('available.test')).id).toBe(available.id)

  for (const blank of ['', '   ']) {
    await expect(createStore(blank)).rejects.toMatchObject({
      errors: { domain: ['Enter a non-empty string.'] },
    })
  }

  const input = { ...lookup('extra.test'), extra: 'x' }

  await expect(
    Reflect.apply(RegistryStore.create, RegistryStore, [input]),
  ).rejects.toMatchObject({
    errors: { extra: ['This is not a lookup field.'] },
  })
})

test('keeps an unknown ID empty and rejects the wrong addressing methods', async () => {
  const id = crypto.randomUUID()

  await expect(RegistryStore.get(id).add('unknown')).rejects.toBeInstanceOf(
    RecordNotFound,
  )

  await expectEmpty(durableObjectStub(RegistryStore, id))

  expect(() =>
    Reflect.apply(RegistryStore.named, RegistryStore, ['wrong']),
  ).toThrow(TypeError)

  expect(() => Reflect.apply(RegistryStore.get, RegistryStore, [])).toThrow(
    TypeError,
  )

  expect(() => Reflect.apply(Counter.get, Counter, ['wrong'])).toThrow(
    TypeError,
  )

  await expect(Reflect.apply(Counter.create, Counter, [])).rejects.toThrow(
    TypeError,
  )

  await expect(
    Reflect.apply(RegistryOutlet.findBy, RegistryOutlet, [{}]),
  ).rejects.toThrow('has no lookup fields')

  class MissingDatabase extends DurableObject {
    static readonly lookup = [] as const
  }
  await expect(MissingDatabase.create()).rejects.toThrow('@pistonjs/database')

  class Reserved extends DurableObject {
    static readonly lookup = [] as const
    destroy(): void {}
  }

  expect(() => exportDurableObject(Reserved)).toThrow(
    'conflicts with a registered Durable Object handle',
  )
})

test('sweeps old pending and deleting rows while keeping current pending rows', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(old.getTime() + 10 * 60_000)
  const pending = await staleRow('pending', 'pending.example')
  const deleting = await staleRow('deleting', 'deleting.example')

  await expect(createStore('pending.example')).rejects.toBeInstanceOf(
    RecordInvalid,
  )

  expect(
    await RegisteredObject.where({ uuid: [pending, deleting] }).count(),
  ).toBe(2)

  vi.mocked(Date.now).mockReturnValue(old.getTime() + 10 * 60_000 + 1)
  const replacement = await createStore('pending.example')
  expect(replacement.id).not.toBe(pending)

  expect(
    await RegisteredObject.where({ uuid: [pending, deleting] }).count(),
  ).toBe(0)

  await expectEmpty(durableObjectStub(RegistryStore, pending))
  await expectEmpty(durableObjectStub(RegistryStore, deleting))
})

test('renames onto a key that an interrupted create held for ten minutes', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(old.getTime())
  const store = await createStore('live.example')
  const pending = await staleRow('pending', 'wanted.example')

  await expect(store.rename(lookup('wanted.example'))).rejects.toBeInstanceOf(
    RecordInvalid,
  )

  clock.mockReturnValue(old.getTime() + 10 * 60_000 + 1)
  await store.rename(lookup('wanted.example'))

  expect((await findStore('wanted.example')).id).toBe(store.id)
  await expectEmpty(durableObjectStub(RegistryStore, pending))
})

test('leaves a row alone once a migration gave it to a renamed class', async () => {
  const store = await createStore('moved.example')
  await store.add('kept')

  await env.DB.prepare(
    "UPDATE registered_objects SET object_class = 'Shop', lookup_key = json_set(lookup_key, '$[0]', 'Shop')",
  ).run()

  const moved = await RegisteredObject.where({ uuid: store.id }).first()

  await expect(store.rename(lookup('old.example'))).rejects.toBeInstanceOf(
    RecordNotFound,
  )

  await store.destroy()

  const after = await RegisteredObject.where({ uuid: store.id }).first()
  expect(after).toEqual(moved)
  expect(await store.titles()).toEqual(['kept'])
})

test('clears storage and its reservation when the object fails to wake', async () => {
  const ids: string[] = []
  const namespace = exports.RegistryBroken

  await withExports(
    {
      ...exports,
      RegistryBroken: {
        getByName(id: string) {
          ids.push(id)

          return namespace.getByName(id)
        },
      },
    },
    async () => {
      await expect(
        RegistryBroken.create({ domain: 'broken.example' }),
      ).rejects.toBeInstanceOf(MigrationFailed)
    },
  )

  expect(
    await RegisteredObject.where({ objectClass: 'RegistryBroken' }).count(),
  ).toBe(0)

  for (const id of new Set(ids))
    await expectEmpty(durableObjectStub(RegistryBroken, id))
})

test('pages ready rows by ID in groups of 100', async () => {
  const rows = Array.from({ length: 104 }, (_, index) => ({
    objectClass: 'RegistryStore',
    uuid: crypto.randomUUID(),
    lookup: JSON.stringify(lookup(`store${index}.example`)),
    lookupKey: `key-${index}`,
    state: [1, 100].includes(index) ? 'deleting' : 'ready',
  }))

  await env.DB.batch(
    rows.map((row) =>
      env.DB.prepare(
        'INSERT INTO registered_objects (object_class, uuid, lookup, lookup_key, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0)',
      ).bind(row.objectClass, row.uuid, row.lookup, row.lookupKey, row.state),
    ),
  )

  const expected = rows
    .filter(({ state }) => state === 'ready')
    .map(({ uuid }) => uuid)

  expect(await listedIds()).toEqual(expected)
})
