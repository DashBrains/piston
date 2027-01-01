import { runInDurableObject } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { expect, it, vi } from 'vitest'
import { bucket } from '../src/index.js'
import { type FileStore } from './file-store.js'

const { FILE_STORE: namespace } = env as {
  FILE_STORE: DurableObjectNamespace<FileStore>
}

it('uses the object ID and waits for SQLite to sync before removing replaced or deleted files', async () => {
  const id = namespace.newUniqueId()
  const stub = namespace.get(id)
  const original = await stub.create()
  const prefix = `objects/${id.toString()}/files/`
  expect(original.key).toMatch(new RegExp(`^${prefix}[\\da-f-]{36}$`))

  const replacement = await runInDurableObject(
    stub,
    async (instance, { storage }) => {
      const events: string[] = []
      const sync = storage.sync.bind(storage)
      const remove = bucket().delete.bind(bucket())

      const syncSpy = vi.spyOn(storage, 'sync').mockImplementation(async () => {
        await sync()
        events.push('sync')
      })

      const deleteSpy = vi
        .spyOn(bucket(), 'delete')
        .mockImplementation(async (keys) => {
          events.push('delete')
          await remove(keys)
        })

      try {
        const key = await instance.replace(original.id)
        expect(events).toEqual(['sync', 'delete'])
        expect(key).toMatch(new RegExp(`^${prefix}[\\da-f-]{36}$`))
        expect(key).not.toBe(original.key)
        expect(await bucket().head(original.key ?? '')).toBeNull()

        expect(await (await bucket().get(key ?? ''))?.text()).toBe(
          '%PDF-1.7\nreplaced',
        )

        await instance.destroy(original.id)
        expect(events).toEqual(['sync', 'delete', 'sync', 'delete'])

        return key
      } finally {
        syncSpy.mockRestore()
        deleteSpy.mockRestore()
      }
    },
  )

  expect(await bucket().head(replacement ?? '')).toBeNull()
})

it.each([
  ['replace', false],
  ['destroy', false],
  ['replace', true],
  ['destroy', true],
] as const)(
  'keeps the old file when %s throws (nested: %s)',
  async (action, nested) => {
    const stub = namespace.get(namespace.newUniqueId())
    const { id, key } = await stub.create()

    await runInDurableObject(stub, async (instance) => {
      await expect(
        instance.changeInTransaction(id, action, 'throw', nested),
      ).rejects.toThrow('Cancel the change')
    })

    expect(await bucket().head(key ?? '')).not.toBeNull()
    expect(await stub.read(id)).toBe('%PDF-1.7\nobject')
  },
)

it.each([
  ['replace', false],
  ['destroy', false],
  ['replace', true],
  ['destroy', true],
] as const)(
  'keeps the old file when %s calls rollback (nested: %s)',
  async (action, nested) => {
    const stub = namespace.get(namespace.newUniqueId())
    const { id, key } = await stub.create()

    expect(
      await stub.changeInTransaction(id, action, 'rollback', nested),
    ).toEqual({
      result: 'callback result',
      originalExists: true,
    })

    expect(await bucket().head(key ?? '')).not.toBeNull()
    expect(await stub.read(id)).toBe('%PDF-1.7\nobject')
  },
)

it.each(['replace', 'destroy'] as const)(
  'keeps the old file when %s started outside the transaction that rolls back',
  async (action) => {
    const stub = namespace.get(namespace.newUniqueId())
    const { id, key } = await stub.create()
    await stub.changeBesideTransaction(id, action)

    expect(await bucket().head(key ?? '')).not.toBeNull()
    expect(await stub.read(id)).toBe('%PDF-1.7\nobject')
  },
)

it('keeps the old file when the transaction began outside Piston', async () => {
  const stub = namespace.get(namespace.newUniqueId())
  const { id, key } = await stub.create()
  await stub.replaceAndRollBack(id)

  expect(await bucket().head(key ?? '')).not.toBeNull()
  expect(await stub.read(id)).toBe('%PDF-1.7\nobject')
})

it.each(['replace', 'destroy'] as const)(
  'retires the old file after the outer transaction commits %s',
  async (action) => {
    const stub = namespace.get(namespace.newUniqueId())
    const { id, key } = await stub.create()

    expect(await stub.changeInTransaction(id, action, 'commit', true)).toEqual({
      result: 'callback result',
      originalExists: true,
    })

    expect(await bucket().head(key ?? '')).toBeNull()
  },
)
