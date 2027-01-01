import { bucket } from '../bucket.js'
import { fileName } from './file-name.js'
import { fileResponse } from './file-response.js'
import { normalizedType } from './media-types.js'

export interface FileDetails {
  readonly name: string
  readonly type: string
  readonly size: number
}

export interface StoredMetadata extends FileDetails {
  readonly key: string
  readonly checksum: string
}

type FileState =
  | {
      readonly kind: 'pending'
      readonly file: File
      readonly details: FileDetails
    }
  | { readonly kind: 'stored'; readonly details: StoredMetadata }

export const fromFile = Symbol('fromFile')
export const fromMetadata = Symbol('fromMetadata')
export const pendingFile = Symbol('pendingFile')
export const storedMetadata = Symbol('storedMetadata')

export class StoredFileNotFound extends Error {
  override readonly name = 'StoredFileNotFound'

  constructor(readonly key: string) {
    super(`The stored file at ${key} was not found in BUCKET.`)
  }
}

/** A model file. Its key and checksum become available after the first save. */
export class StoredFile {
  readonly #state: FileState

  private constructor(state: FileState) {
    this.#state = state
  }

  static [fromFile](file: File, type = normalizedType(file.type)): StoredFile {
    return new StoredFile({
      kind: 'pending',
      file,
      details: { name: fileName(file.name), type, size: file.size },
    })
  }

  static [fromMetadata](metadata: StoredMetadata): StoredFile {
    return new StoredFile({ kind: 'stored', details: { ...metadata } })
  }

  get key(): string | undefined {
    return this.#state.kind === 'stored' ? this.#state.details.key : undefined
  }

  get name(): string {
    return this.#state.details.name
  }

  get type(): string {
    return this.#state.details.type
  }

  get size(): number {
    return this.#state.details.size
  }

  get checksum(): string | undefined {
    return this.#state.kind === 'stored'
      ? this.#state.details.checksum
      : undefined
  }

  [pendingFile](): File | undefined {
    return this.#state.kind === 'pending' ? this.#state.file : undefined
  }

  [storedMetadata](): StoredMetadata {
    if (this.#state.kind === 'pending') {
      throw new Error('Save the file before writing its metadata.')
    }

    return { ...this.#state.details }
  }

  async stream(): Promise<ReadableStream> {
    const source = await this.#body()

    return source instanceof Blob ? source.stream() : source.body
  }

  async text(): Promise<string> {
    return (await this.#body()).text()
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    return (await this.#body()).arrayBuffer()
  }

  toJSON(): FileDetails {
    return { name: this.name, type: this.type, size: this.size }
  }

  async '~response'(request: Request): Promise<Response> {
    return fileResponse(this[storedMetadata](), request)
  }

  async #body(): Promise<File | R2ObjectBody> {
    const state = this.#state

    if (state.kind === 'pending') return state.file

    const { key } = state.details
    const stored = await bucket().get(key)

    if (stored === null) throw new StoredFileNotFound(key)

    return stored
  }
}
