import { runInDurableObject } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { expect, it, vi } from 'vitest'
import { bucket } from '../src/index.js'
import { type FileStore } from './file-store.js'

it('uses the object ID and waits for SQLite to sync before removing replaced or deleted files', async () => {
  const { FILE_STORE: namespace } = env as {
    FILE_STORE: DurableObjectNamespace<FileStore>
  }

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
