export const storageBinding = 'BUCKET'
export const defaultBucket = { type: 'r2' } as const

interface StorageBinding {
  readonly type: string
}

/** Adds the default `BUCKET` to a Worker's bindings, or keeps the declared one. */
export function withStorage<Bindings extends Record<string, StorageBinding>>(
  bindings: Bindings | undefined,
): Bindings & { [storageBinding]: typeof defaultBucket } {
  const declared = bindings?.[storageBinding]

  if (declared !== undefined && declared.type !== 'r2') {
    throw new Error('The Worker binding BUCKET must be an R2 bucket.')
  }

  const cache = bindings?.CACHE

  if (cache !== undefined && cache.type !== 'kv') {
    throw new Error('The Worker binding CACHE must be a Workers KV namespace.')
  }

  return { [storageBinding]: defaultBucket, ...bindings } as Bindings & {
    [storageBinding]: typeof defaultBucket
  }
}
