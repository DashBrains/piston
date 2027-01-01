import { type FieldLocation } from '@pistonjs/database'
import { removeFiles } from '../bucket-files.js'
import { filePrefix } from '../file-keys.js'
import { disposition } from '../files/index.js'
import { bucket } from '../bucket.js'
import { StoredFile, fromMetadata, pendingFile } from './stored-file.js'

export async function storeFile(
  value: StoredFile,
  { isInTransaction, ...location }: FieldLocation,
  isPublic: boolean,
): Promise<StoredFile> {
  const prefix = filePrefix({
    ...location,
    visibility: isPublic ? 'public' : 'files',
  })

  const key = `${prefix}${crypto.randomUUID()}`

  const httpMetadata = {
    contentType: value.type,
    contentDisposition: disposition(value.type, value.name),
  }

  const file = value[pendingFile]()

  try {
    const stored =
      file === undefined
        ? await copyFile(value, key, httpMetadata, isInTransaction)
        : await bucket().put(key, file, { httpMetadata })

    return StoredFile[fromMetadata](
      {
        key,
        name: value.name,
        type: stored.httpMetadata?.contentType ?? value.type,
        size: stored.size,
        // A single put also uses its checksum as the ETag.
        checksum: stored.checksums.toJSON().md5 ?? stored.etag,
      },
      isPublic,
    )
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

async function copyFile(
  file: StoredFile,
  key: string,
  httpMetadata: R2HTTPMetadata,
  isInTransaction: boolean,
): Promise<R2Object> {
  // R2 never finishes reading a stream while an object's transaction is open.
  if (isInTransaction) {
    return bucket().put(key, await file.arrayBuffer(), { httpMetadata })
  }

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
