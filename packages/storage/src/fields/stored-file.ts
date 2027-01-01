import { type Duration } from '@pistonjs/core/duration'
import { bucket } from '../bucket.js'
import { pathForPublicKey } from '../file-keys.js'
import {
  StoredFileNotFound,
  claimedType,
  fileName,
  fileResponse,
} from '../files/index.js'
import {
  publicFileURL,
  requirePublicFileURL,
  temporaryFileURL,
} from '../public-files.js'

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
export const fileVisibility = Symbol('fileVisibility')
export const savedKey = Symbol('savedKey')
export const storedMetadata = Symbol('storedMetadata')

/** A model file. Its key and checksum become available after the first save. */
export class StoredFile {
  readonly #state: FileState
  readonly #copyOnSave: boolean

  protected constructor(state: FileState, copyOnSave = false) {
    this.#state = state
    this.#copyOnSave = copyOnSave
  }

  static [fromFile](
    file: File,
    type = claimedType(file.type),
    isPublic = false,
  ): StoredFile {
    const kind = isPublic ? PublicStoredFile : StoredFile

    return new kind({
      kind: 'pending',
      file,
      details: { name: fileName(file.name), type, size: file.size },
    })
  }

  static [fromMetadata](
    metadata: StoredMetadata,
    isPublic: true,
  ): PublicStoredFile
  static [fromMetadata](
    metadata: StoredMetadata,
    isPublic?: boolean,
  ): StoredFile
  static [fromMetadata](
    metadata: StoredMetadata,
    isPublic = false,
  ): StoredFile {
    const kind = isPublic ? PublicStoredFile : StoredFile

    return new kind({ kind: 'stored', details: { ...metadata } })
  }

  [fileVisibility](isPublic: boolean): StoredFile {
    const key = this.key

    const copyOnSave =
      key !== undefined && (pathForPublicKey(key) !== undefined) !== isPublic

    if (
      isPublic === this instanceof PublicStoredFile &&
      copyOnSave === this.#copyOnSave
    )
      return this

    const kind = isPublic ? PublicStoredFile : StoredFile

    return new kind(this.#state, copyOnSave)
  }

  [savedKey](): string | undefined {
    // An explicit assignment across visibilities stages a copy of the source.
    return this.#copyOnSave ? undefined : this.key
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

  /** Gives anyone with the link access to this saved file until it expires. */
  temporaryUrl({
    expiresIn,
  }: {
    readonly expiresIn: Duration
  }): Promise<string> {
    return temporaryFileURL(this[savedKey](), expiresIn)
  }

  toJSON(): FileDetails {
    return { name: this.name, type: this.type, size: this.size }
  }

  async '~response'(request: Request): Promise<Response> {
    const metadata = this[storedMetadata]()

    return fileResponse(metadata.key, request, {
      file: metadata,
      cache: 'private',
    })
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

export interface PublicFileDetails extends FileDetails {
  readonly url?: string
}

/** A model file whose field allows the Worker to serve a public link. */
export class PublicStoredFile extends StoredFile {
  url(): string {
    return requirePublicFileURL(this.key)
  }

  override toJSON(): PublicFileDetails {
    const details = super.toJSON()
    const url = publicFileURL(this.key)

    return url === undefined ? details : { ...details, url }
  }
}
