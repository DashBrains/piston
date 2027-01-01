import { ApplicationError, InvalidInput, RouteNotFound } from '@pistonjs/core'
import {
  Model,
  type Query,
  RecordHasChildren,
  RecordInvalid,
  RecordNotFound,
  string,
} from '@pistonjs/database'
import { RpcTarget } from 'cloudflare:workers'
import { type ObjectResult, DurableObject } from '@pistonjs/objects'

type RequiredText = ReturnType<ReturnType<typeof string>['required']>
type HiddenText = ReturnType<RequiredText['hidden']>

const fields: { title: RequiredText; secret: HiddenText } = {
  title: string().required(),
  secret: string().required().hidden(),
}

const NoteModel: ReturnType<typeof Model.fields<typeof Model, typeof fields>> =
  Model.fields(fields)

class Note extends NoteModel {}

export class LimitReached extends ApplicationError {
  static override status = 429

  constructor(readonly limit: number) {
    super('The note limit was reached.')
  }
}

export class UnexpectedError extends Error {
  override readonly name = 'UnexpectedError'
}

export class ImportFailed extends ApplicationError {
  static override status = 409

  readonly retry: () => void = () => {}

  constructor(options?: ErrorOptions) {
    super('The file is not valid.', options)
    this.name = 'BadImport'
  }
}

export class PlainFailure extends Error {}

export class Cursor extends RpcTarget {
  #position = 0

  next(): number {
    return ++this.#position
  }
}

const titles = { title: ['A title is required.'] }

export function fail(kind: string): never {
  switch (kind) {
    case 'missing':
      throw new RecordNotFound('Note', 7)
    case 'children':
      throw new RecordHasChildren('Note', 7)
    case 'invalid':
      throw new RecordInvalid('Note', titles)
    case 'input':
      throw new InvalidInput(titles)
    case 'route':
      throw new RouteNotFound()
    case 'application':
      throw new ApplicationError('This note cannot be shared.')
    case 'limit':
      throw new LimitReached(3)
    case 'import':
      throw new ImportFailed({ cause: new Response('not cloneable') })
    case 'cause':
      throw new ImportFailed({ cause: new RecordNotFound('Note', 7) })
    case 'plain':
      throw new PlainFailure('plain failure')
    case 'type':
      throw new TypeError('wrong type')
    case 'borrowed name':
      throw Object.assign(new Error('private token'), { name: 'LimitReached' })
    case 'borrowed class':
      throw Object.assign(new Error('private token'), {
        constructor: LimitReached,
      })
    case 'getter':
      throw Object.defineProperty(new LimitReached(3), 'broken', {
        enumerable: true,
        get() {
          throw new Error('The getter failed.')
        },
      })
    case 'metadata':
      throw Object.assign(new LimitReached(3), { constructor: 'data' })
    default:
      throw new UnexpectedError('private failure details')
  }
}

type NoteData = ObjectResult<Note>

export class Download {
  '~response'(_request: Request): Promise<Response> {
    return Promise.resolve(new Response('file'))
  }

  toJSON(): { name: string } {
    return { name: 'file' }
  }
}

export class Library extends DurableObject {
  note(): Note {
    return new Note({ title: 'A note', secret: 'private note data' })
  }

  noteArray(): Note[] {
    return [this.note()]
  }

  downloads(): Download[] {
    return [new Download()]
  }

  nested(): { notes: [Note]; inner: { note: Note } } {
    const note = this.note()

    return { notes: [note], inner: { note } }
  }

  disposed = 0

  cachedNote(): Promise<NoteData> {
    return this.cached('note', '1 hour', () => this.note())
  }

  cursor(): Cursor {
    return new Cursor()
  }

  disposable(): { value: number } & Disposable {
    return {
      value: 1,
      [Symbol.dispose]: () => {
        this.disposed++
      },
    }
  }

  disposals(): number {
    return this.disposed
  }

  localSecret(): string {
    return this.note().secret
  }

  notes(): Query<Note> {
    return Note.order('id')
  }

  findNote(id: number): Promise<Note> {
    return Note.find(id)
  }

  values(): {
    date: Date
    map: Map<number, string>
    set: Set<number>
    stream: ReadableStream<Uint8Array>
  } {
    const response = new Response('stream')

    if (response.body === null) throw new Error('Missing stream')

    return {
      date: new Date('2026-01-01T00:00:00Z'),
      map: new Map([[1, 'one']]),
      set: new Set([1]),
      stream: response.body,
    }
  }

  saveInvalid(): Promise<void> {
    return new Note({ title: '', secret: 'private note data' }).save()
  }

  fail(kind: string): never {
    return fail(kind)
  }
}
