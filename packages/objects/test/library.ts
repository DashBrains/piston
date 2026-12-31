import { ApplicationError, InvalidInput, RouteNotFound } from '@pistonjs/core'
import {
  Model,
  type Query,
  RecordHasChildren,
  RecordInvalid,
  RecordNotFound,
  string,
} from '@pistonjs/database'
import { DurableObject } from '@pistonjs/objects'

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
    default:
      throw new UnexpectedError('private failure details')
  }
}

export class Library extends DurableObject {
  note(): Note {
    return new Note({ title: 'A note', secret: 'private note data' })
  }

  noteArray(): Note[] {
    return [this.note()]
  }

  nested(): { notes: [Note]; inner: { note: Note } } {
    const note = this.note()

    return { notes: [note], inner: { note } }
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
