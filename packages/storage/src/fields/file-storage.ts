import { bucket } from '../bucket.js'
import { StoredFile, fromMetadata, pendingFile } from './stored-file.js'

const deleteLimit = 1000

export async function storeFile(
  value: StoredFile,
  objectId: string | undefined,
): Promise<StoredFile> {
  const prefix = objectId === undefined ? 'files/' : objectPrefix(objectId)
  const key = `${prefix}${crypto.randomUUID()}`
  const httpMetadata = { contentType: value.type }
  const file = value[pendingFile]()

  try {
    const stored =
      file === undefined
        ? await copyFile(value, key, httpMetadata)
        : await bucket().put(key, file, { httpMetadata })

    return StoredFile[fromMetadata]({
      key,
      name: value.name,
      type: stored.httpMetadata?.contentType ?? value.type,
      size: stored.size,
      // A single put also uses its checksum as the ETag.
      checksum: stored.checksums.toJSON().md5 ?? stored.etag,
    })
  } catch (error) {
    try {
      // No row can refer to this key, even if the failed put reached R2.
      await removeFiles([key])
    } catch (cleanupError) {
      // eslint-disable-next-line no-console -- The failed upload still owns the original error.
      console.error(
        new Error('Could not remove a file after a failed upload.', {
          cause: cleanupError,
        }),
      )
    }

    throw error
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
  const prefix = objectPrefix(id.toString())
  let cursor: string | undefined

  for (;;) {
    const page = await bucket().list({
      prefix,
      ...(cursor !== undefined && { cursor }),
    })

    if (page.objects.length > 0)
      await removeFiles(page.objects.map(({ key }) => key))
    if (!page.truncated) return
    if (!page.cursor || page.cursor === cursor)
      throw new Error('BUCKET did not advance its cursor while listing files.')

    cursor = page.cursor
  }
}

function objectPrefix(objectId: string): string {
  return `objects/${objectId}/files/`
}

async function copyFile(
  file: StoredFile,
  key: string,
  httpMetadata: R2HTTPMetadata,
): Promise<R2Object> {
  const source = await file.stream()
  const { readable, writable } = new FixedLengthStream(file.size)
  const controller = new AbortController()
  const pumping = source.pipeTo(writable, { signal: controller.signal })
  const putting = bucket().put(key, readable, { httpMetadata })

  try {
    const [stored] = await Promise.all([putting, pumping])

    return stored
  } catch (error) {
    controller.abort(error)
    await Promise.allSettled([putting, pumping])
    throw error
  }
}
