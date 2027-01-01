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
  const prefix = `objects/${id.toString()}/files/documents/file/`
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
  ['copy', false],
  ['copy', true],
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

it.each(['replace', 'copy', 'destroy'] as const)(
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

it('cleans only the current object and refuses to read data that could roll back', async () => {
  const id = namespace.newUniqueId()
  const stub = namespace.get(id)
  const other = namespace.get(namespace.newUniqueId())
  const original = await stub.create()
  const otherFile = await other.create()
  const prefix = `objects/${id.toString()}`
  const privateOrphan = `${prefix}/files/documents/file/${crypto.randomUUID()}`
  const publicOrphan = `${prefix}/public/documents/file/${crypto.randomUUID()}`
  const storage = bucket()
  await storage.put(privateOrphan, 'private')
  await storage.put(publicOrphan, 'public')

  await runInDurableObject(stub, async (instance, { storage: sqlite }) => {
    const list = storage.list.bind(storage)

    const pages = vi
      .spyOn(storage, 'list')
      .mockImplementation(async (options) => {
        const page = await list(options)

        for (const file of page.objects) {
          Object.defineProperty(file, 'uploaded', { value: new Date(0) })
        }

        return page
      })

    try {
      await expect(instance.cleanInTransaction(original.id)).rejects.toThrow(
        'outside the Durable Object storage transaction',
      )

      expect(await storage.head(original.key ?? '')).not.toBeNull()
      sqlite.sql.exec('INSERT INTO archived_documents SELECT * FROM documents')
      sqlite.sql.exec('DELETE FROM documents')
      expect(await instance.clean()).toBe(2)
    } finally {
      pages.mockRestore()
    }
  })

  expect(await (await storage.get(original.key ?? ''))?.text()).toBe(
    '%PDF-1.7\nobject',
  )

  expect(await other.read(otherFile.id)).toBe('%PDF-1.7\nobject')
  expect(await storage.head(privateOrphan)).toBeNull()
  expect(await storage.head(publicOrphan)).toBeNull()
})
