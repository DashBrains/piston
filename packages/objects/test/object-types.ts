import { expectTypeOf } from 'vitest'
import { Counter } from './counter.js'
import { Library } from './library.js'
import { type ObjectStub, DurableObject } from '@pistonjs/objects'

class TypedRecord {
  readonly hidden = 'private'

  '~input'(): void {}

  toJSON(): { id: number } {
    return { id: 1 }
  }
}

class TypeFixture extends DurableObject<{ TOKEN: string }> {
  details(): { nested: readonly [TypedRecord, Date]; records: TypedRecord[] } {
    const record = new TypedRecord()

    return { nested: [record, new Date()], records: [record] }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  parsed(): any {
    return JSON.parse('{}')
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  wrapped(): { data: any } {
    return { data: 1 }
  }

  counter(): () => number {
    return () => 1
  }

  self(): this {
    return this
  }

  take(name: string, count?: number): number {
    return count ?? name.length
  }

  protected helper(): void {}
  private secret(): string {
    return this.env.TOKEN
  }

  token(): string {
    return this.secret()
  }
}

// @ts-expect-error Cloudflare does not accept arbitrary regions.
class InvalidLocation extends DurableObject {
  static override readonly location = 'atlantis'
}

type NoteJSON = {
  id: number
  title: string
  createdAt: Date
  updatedAt: Date
}

function calls(): void {
  expectTypeOf<typeof Counter.location>().toEqualTypeOf<'weur'>()
  const counter = Counter.get()
  expectTypeOf(counter).toEqualTypeOf<ObjectStub<Counter>>()
  expectTypeOf(counter.inherited('label')).toEqualTypeOf<Promise<string>>()
  expectTypeOf(counter.add(1)).toEqualTypeOf<Promise<number>>()
  expectTypeOf(Counter.named('x')).toEqualTypeOf<typeof counter>()

  const library = Library.get()

  expectTypeOf(library.note()).toEqualTypeOf<Promise<NoteJSON>>()
  expectTypeOf(library.noteArray()).toEqualTypeOf<Promise<NoteJSON[]>>()
  expectTypeOf(library.notes()).toEqualTypeOf<Promise<NoteJSON[]>>()
  expectTypeOf(library.findNote(1)).toEqualTypeOf<Promise<NoteJSON>>()

  expectTypeOf(library.nested()).toEqualTypeOf<
    Promise<{ notes: [NoteJSON]; inner: { note: NoteJSON } }>
  >()

  expectTypeOf(library.values()).toEqualTypeOf<
    Promise<ReturnType<Library['values']>>
  >()

  const fixture = TypeFixture.get()

  expectTypeOf(fixture.details()).toEqualTypeOf<
    Promise<{
      nested: readonly [{ id: number }, Date]
      records: { id: number }[]
    }>
  >()

  expectTypeOf(fixture.parsed()).resolves.toBeAny()

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  expectTypeOf(fixture.wrapped()).toEqualTypeOf<Promise<{ data: any }>>()
  expectTypeOf(fixture.counter()).toExtend<Promise<Rpc.Stub<() => number>>>()
  expectTypeOf(fixture.self()).resolves.toBeNever()

  expectTypeOf(fixture.take).toEqualTypeOf<
    (name: string, count?: number) => Promise<number>
  >()

  expectTypeOf<
    Extract<
      keyof typeof counter,
      | 'appPrivate'
      | 'appProtected'
      | 'cached'
      | 'ctx'
      | 'env'
      | 'field'
      | 'countLabel'
      | 'fetch'
      | 'connect'
      | 'alarm'
      | 'webSocketMessage'
      | 'webSocketClose'
      | 'webSocketError'
      | 'then'
    >
  >().toBeNever()

  expectTypeOf<Extract<keyof typeof fixture, 'helper' | 'secret'>>().toBeNever()
}

void calls
void InvalidLocation
