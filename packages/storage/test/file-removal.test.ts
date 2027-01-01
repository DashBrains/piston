import { expect, it, vi } from 'vitest'
import { bucket } from '../src/index.js'
import { removeFiles } from '../src/fields/file-storage.js'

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
