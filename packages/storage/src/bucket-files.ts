import { bucket } from './bucket.js'
import { objectPrefix } from './file-keys.js'

const deleteLimit = 1000

export async function* listFilePages(
  prefix: string,
): AsyncGenerator<readonly R2Object[]> {
  const storage = bucket()
  let cursor: string | undefined

  for (;;) {
    const page = await storage.list({
      prefix,
      ...(cursor !== undefined && { cursor }),
    })

    yield page.objects

    if (!page.truncated) return
    if (!page.cursor || page.cursor === cursor)
      throw new Error('BUCKET did not advance its cursor while listing files.')

    cursor = page.cursor
  }
}

export async function removeFiles(keys: string[]): Promise<void> {
  const storage = bucket()
  const failures: unknown[] = []

  for (let start = 0; start < keys.length; start += deleteLimit) {
    try {
      await storage.delete(keys.slice(start, start + deleteLimit))
    } catch (error) {
      failures.push(error)
    }
  }

  if (failures.length > 0)
    throw new AggregateError(failures, 'Could not delete files from BUCKET.')
}

/** Deletes every file that the records inside one Durable Object had. */
export async function removeObjectFiles(id: DurableObjectId): Promise<void> {
  for await (const page of listFilePages(objectPrefix(id.toString()))) {
    if (page.length > 0) await removeFiles(page.map(({ key }) => key))
  }
}
