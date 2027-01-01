import { routes } from '@pistonjs/core'
import { expectTypeOf } from 'vitest'
import { Counter } from './counter.js'
import { Library } from './library.js'
import { Store } from './store.js'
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
  expectTypeOf(Counter.current()).toEqualTypeOf<Counter>()

  expectTypeOf(Store.current().transaction(() => 1)).toEqualTypeOf<
    Promise<number>
  >()

  expectTypeOf(
    Store.current().transaction(async () => new Date()),
  ).toEqualTypeOf<Promise<Date>>()

  const library = Library.get()

  expectTypeOf(library.note()).toEqualTypeOf<Promise<NoteJSON>>()
  expectTypeOf(library.noteArray()).toEqualTypeOf<Promise<NoteJSON[]>>()
  expectTypeOf(library.notes()).toEqualTypeOf<Promise<NoteJSON[]>>()
  expectTypeOf(library.downloads()).toEqualTypeOf<Promise<{ name: string }[]>>()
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
      | 'transaction'
      | 'laterIn'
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

class SingleLookupStore extends DurableObject {
  static readonly lookup = ['domain'] as const

  catalog(): string[] {
    return []
  }
}

class MultiLookupStore extends DurableObject {
  static readonly lookup = ['tenant', 'domain'] as const
}

class EmptyLookupStore extends DurableObject {
  static readonly lookup = [] as const
}

function insideTypes(): void {
  routes((r) => {
    r.inside(
      Store,
      () => Store.get(),
      () => {},
    )

    r.inside(
      Store,
      () => Store.named('a'),
      () => {},
    )

    r.inside(
      Store,
      async () => Store.named('a'),
      () => {},
    )

    r.inside(
      Store,
      // @ts-expect-error Counter client does not belong to Store.
      () => Counter.named('a'),
      () => {},
    )

    r.scope('/admin/:store', (r) => {
      r.inside(
        Store,
        (c) => {
          const name: string = c.req.param('store')

          return Store.named(name)
        },
        () => {},
      )
    })

    r.inside(SingleLookupStore, { by: 'domain' }, () => {})

    // @ts-expect-error Wrong lookup key for SingleLookupStore.
    r.inside(SingleLookupStore, { by: 'other' }, () => {})

    // @ts-expect-error Multi-key lookup cannot use { by }.
    r.inside(MultiLookupStore, { by: 'domain' }, () => {})

    // @ts-expect-error Empty lookup cannot use { by }.
    r.inside(EmptyLookupStore, { by: 'domain' }, () => {})

    // @ts-expect-error Unregistered class cannot use { by }.
    r.inside(Counter, { by: 'domain' }, () => {})
  })
}

void calls
void insideTypes
void InvalidLocation

abstract class TimerBase extends DurableObject {
  inheritedMethod(tag: string): string {
    return tag
  }

  protected baseProtected(): void {}
}

class TimerCart extends TimerBase {
  readonly label = 'cart'

  async add(productId: number): Promise<void> {
    await this.laterIn('1 hour', 'remind', productId)
    await this.laterIn('30 seconds', 'inheritedMethod', 'base')
    await this.laterIn('2 days', 'cleanup')
    await this.laterIn('5 minutes', 'notify', productId)
    await this.laterIn('5 minutes', 'notify', productId, 'hi')
    await this.laterIn('1 minute', 'tag', 'a', 'b')
    await this.laterIn('1 minute', 'record', { kind: 'a', tags: ['x'] })
    await this.laterIn('1 minute', 'choose', 'a')

    await this.laterIn(
      '1 minute',
      'rich',
      new Date(),
      new Uint8Array([1]),
      new Map([['k', 1]]),
      new Set(['s']),
    )

    // @ts-expect-error Unknown method name.
    await this.laterIn('1 minute', 'missing')

    // @ts-expect-error Wrong argument type.
    await this.laterIn('1 minute', 'remind', 'not-a-number')

    // @ts-expect-error Missing required argument.
    await this.laterIn('1 minute', 'remind')

    // @ts-expect-error Wrong second optional argument type.
    await this.laterIn('1 minute', 'notify', 1, 2)

    // @ts-expect-error Wrong literal union member.
    await this.laterIn('1 minute', 'record', { kind: 'c', tags: ['x'] })

    // @ts-expect-error Wrong literal union argument.
    await this.laterIn('1 minute', 'choose', 'c')

    // @ts-expect-error Private methods are not allowed.
    await this.laterIn('1 minute', 'secret')

    // @ts-expect-error Protected methods are not allowed.
    await this.laterIn('1 minute', 'baseProtected')

    // @ts-expect-error Handlers are not allowed.
    await this.laterIn('1 minute', 'fetch', new Request('https://app.test'))

    // @ts-expect-error Handlers are not allowed.
    await this.laterIn('1 minute', 'alarm')

    // @ts-expect-error Internal DurableObject methods are not allowed.
    await this.laterIn('1 minute', 'laterIn', '1 minute', 'cleanup')

    // @ts-expect-error Internal DurableObject methods are not allowed.
    await this.laterIn('1 minute', 'cached', 'k', '1 minute', () => 1)

    // @ts-expect-error Fields are not callable methods.
    await this.laterIn('1 minute', 'label')

    // @ts-expect-error Delay must be seconds, minutes, hours or days.
    await this.laterIn('1 week', 'cleanup')
  }

  async remind(productId: number): Promise<void> {
    void productId
  }

  cleanup(): void {}

  notify(id: number, note?: string): void {
    void [id, note]
  }

  tag(...tags: string[]): void {
    void tags
  }

  record(input: { kind: 'a' | 'b'; tags: string[] }): void {
    void input
  }

  choose(kind: 'a' | 'b'): void {
    void kind
  }

  rich(
    when: Date,
    bytes: Uint8Array,
    map: Map<string, number>,
    set: Set<string>,
  ): void {
    void [when, bytes, map, set]
  }

  override fetch(_request: Request): Response {
    return new Response('ok')
  }

  private secret(): void {}
}

class TimerBox<T> extends DurableObject {
  async scheduleSave(value: T): Promise<void> {
    await this.laterIn('1 minute', 'save', value)
    await this.laterIn('1 minute', 'count', 1)

    // @ts-expect-error Not every T is a string.
    await this.laterIn('1 minute', 'save', 'text')

    // @ts-expect-error Wrong argument type beside a generic method.
    await this.laterIn('1 minute', 'count', 'one')
  }

  save(value: T): void {
    void value
  }

  count(by: number): void {
    void by
  }
}

class TimerTextBox extends TimerBox<{ lines: string[] }> {
  async scheduleText(): Promise<void> {
    await this.laterIn('1 minute', 'save', { lines: ['a'] })

    // @ts-expect-error The base class was given another type.
    await this.laterIn('1 minute', 'save', { lines: [1] })
  }
}

class SpecialCart extends TimerCart {
  async scheduleBonus(): Promise<void> {
    await this.laterIn('10 minutes', 'bonus', 'VIP')
    await this.laterIn('1 hour', 'remind', 7)
    await this.laterIn('1 day', 'inheritedMethod', 'sub')

    // @ts-expect-error Wrong argument type in subclass.
    await this.laterIn('10 minutes', 'bonus', 123)
  }

  bonus(code: string): void {
    void code
  }
}

void SpecialCart
void TimerTextBox
