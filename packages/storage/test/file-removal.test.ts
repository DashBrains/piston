import { env } from 'cloudflare:workers'
import { expect, it, vi } from 'vitest'
import { bucket } from '../src/index.js'
import { removeFiles, removeObjectFiles } from '../src/fields/file-storage.js'

it('removes keys in batches of at most 1000 and continues after a batch failure', async () => {
  const keys = Array.from(
    { length: 2001 },
    (_, index) => `deletion-test/${index}`,
  )

  const storage = bucket()
  await storage.put(keys[1000] ?? '', 'delete')
  await storage.put(keys[2000] ?? '', 'delete')

  const remove = vi
    .spyOn(storage, 'delete')
    .mockRejectedValueOnce(new Error('Failed batch'))

  try {
    await expect(removeFiles(keys)).rejects.toThrow(
      'Could not delete files from BUCKET.',
    )

    expect(remove).toHaveBeenNthCalledWith(1, keys.slice(0, 1000))
    expect(remove).toHaveBeenNthCalledWith(2, keys.slice(1000, 2000))
    expect(remove).toHaveBeenNthCalledWith(3, keys.slice(2000))
    expect(await storage.head(keys[1000] ?? '')).toBeNull()
    expect(await storage.head(keys[2000] ?? '')).toBeNull()
  } finally {
    remove.mockRestore()
  }
})

it('continues at the R2 cursor when a truncated page is empty', async () => {
  const { FILE_STORE: namespace } = env as {
    FILE_STORE: DurableObjectNamespace
  }

  const id = namespace.newUniqueId()
  const prefix = `objects/${id.toString()}/files/`
  const storage = bucket()
  const key = `${prefix}file`
  const file = await storage.put(key, 'file')

  if (file === null) throw new Error('Could not store the test file.')

  const list = vi
    .spyOn(storage, 'list')
    .mockResolvedValueOnce({
      objects: [],
      delimitedPrefixes: [],
      truncated: true,
      cursor: 'next-page',
    })
    .mockResolvedValueOnce({
      objects: [file],
      delimitedPrefixes: [],
      truncated: false,
    })

  try {
    await removeObjectFiles(id)

    expect(list).toHaveBeenNthCalledWith(2, { prefix, cursor: 'next-page' })
    expect(await storage.head(key)).toBeNull()
  } finally {
    list.mockRestore()
  }
})

it('keeps listing files after deleting a truncated page', async () => {
  const { FILE_STORE: namespace } = env as {
    FILE_STORE: DurableObjectNamespace
  }

  const id = namespace.newUniqueId()
  const prefix = `objects/${id.toString()}/files/`
  const storage = bucket()
  await storage.put(`${prefix}first`, 'first')
  await storage.put(`${prefix}second`, 'second')
  const list = storage.list.bind(storage)

  const pages = vi
    .spyOn(storage, 'list')
    .mockImplementation((options) => list({ ...options, limit: 1 }))

  try {
    await removeObjectFiles(id)

    expect(pages).toHaveBeenCalledTimes(2)
    expect((await list({ prefix })).objects).toEqual([])
  } finally {
    pages.mockRestore()
  }
})
