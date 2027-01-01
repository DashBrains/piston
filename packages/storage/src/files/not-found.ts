export class StoredFileNotFound extends Error {
  override readonly name = 'StoredFileNotFound'

  constructor(readonly key: string) {
    super(`The stored file at ${key} was not found in BUCKET.`)
  }
}
