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

  return { [storageBinding]: defaultBucket, ...bindings } as Bindings & {
    [storageBinding]: typeof defaultBucket
  }
}
