type RemoveFiles = (id: DurableObjectId) => Promise<void>

let removeFiles: RemoveFiles | undefined

/**
 * Connects what deletes the files of a destroyed object. This package and the
 * storage package do not import each other, so the generated entry joins them.
 */
export function connectObjectFiles(remove: RemoveFiles): void {
  removeFiles = remove
}

export async function removeFilesOf(id: DurableObjectId): Promise<void> {
  await removeFiles?.(id)
}
