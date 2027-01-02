import { Model, RecordNotFound, string } from '@pistonjs/database'
import {
  type ObjectMigration,
  type ObjectTables,
  objectTables,
} from '@pistonjs/database/objects'
import { DurableObject, type TimerDelay } from '@pistonjs/objects'
import { jobObjects } from '@pistonjs/objects/worker'

const TimerItemModel: ReturnType<
  typeof Model.fields<
    typeof Model,
    {
      title: ReturnType<ReturnType<typeof string>['required']>
    }
  >
> = Model.fields({ title: string().required() })

class TimerItem extends TimerItemModel {
  static override tableName = 'timer_items'
}

class Parcel {
  constructor(readonly contents: unknown) {}
}

/** Lets a test decide what happens inside an object. */
export const timerHooks: {
  run: () => void | Promise<void>
  open: () => void
} = { run() {}, open() {} }

export class TimerStore extends DurableObject {
  static override models = [TimerItem]

  scheduleRecord(
    delay: TimerDelay,
    label: string,
    extra?: unknown,
  ): Promise<void> {
    return this.laterIn(delay, 'record', label, extra)
  }

  scheduleItem(delay: TimerDelay, title: string): Promise<void> {
    return this.laterIn(delay, 'createItem', title)
  }

  scheduleFail(
    delay: TimerDelay,
    label: string,
    message: string,
  ): Promise<void> {
    return this.laterIn(delay, 'fail', label, message)
  }

  scheduleFailOnce(
    delay: TimerDelay,
    label: string,
    message: string,
  ): Promise<void> {
    return this.laterIn(delay, 'failOnce', label, message)
  }

  scheduleNotFound(delay: TimerDelay, label: string): Promise<void> {
    return this.laterIn(delay, 'throwNotFound', label)
  }

  scheduleAbort(
    delay: TimerDelay,
    label: string,
    succeedAfter?: number,
  ): Promise<void> {
    return this.laterIn(delay, 'abortRun', label, succeedAfter)
  }

  async scheduleThenAbort(delay: TimerDelay, label: string): Promise<void> {
    await this.laterIn(delay, 'record', label)
    this.ctx.abort('Crash after scheduling')
  }

  scheduleHook(delay: TimerDelay): Promise<void> {
    return this.laterIn(delay, 'hook')
  }

  async hook(): Promise<void> {
    await timerHooks.run()
  }

  scheduleCrash(delay: TimerDelay): Promise<void> {
    return this.laterIn(delay, 'crash')
  }

  scheduleRestart(delay: TimerDelay, next: TimerDelay): Promise<void> {
    return this.laterIn(delay, 'restart', next)
  }

  scheduleChain(delay: TimerDelay, remaining: number): Promise<void> {
    return this.laterIn(delay, 'chain', remaining)
  }

  scheduleJobContextCheck(delay: TimerDelay, label: string): Promise<void> {
    return this.laterIn(delay, 'checkJobContext', label)
  }

  async scheduleModelRecord(
    place: 'argument' | 'array' | 'map' | 'instance',
  ): Promise<void> {
    const item = await TimerItem.create({ title: 'Stored' })

    const values = {
      argument: item,
      array: { items: [item] },
      map: new Map([['item', item]]),
      instance: new Parcel(item),
    }

    await this.laterIn('1 minute', 'record', 'model', values[place])
  }

  async scheduleBadArg(
    kind: 'function' | 'symbol' | 'response',
  ): Promise<void> {
    const bad =
      kind === 'function'
        ? () => 1
        : kind === 'symbol'
          ? Symbol('bad')
          : new Response('bad')

    await this.laterIn('1 minute', 'record', kind, bad)
  }

  async scheduleBadMethod(method: string): Promise<void> {
    await Reflect.apply(Reflect.get(this, 'laterIn'), this, [
      '1 minute',
      method,
    ])
  }

  async scheduleBadDelay(delay: string): Promise<void> {
    await this.laterIn(delay as TimerDelay, 'record', 'bad-delay')
  }

  record(label: string, extra?: unknown): void {
    const events = this.ctx.storage.kv.get<unknown[]>('events') ?? []

    events.push(extra === undefined ? label : { label, extra })
    this.ctx.storage.kv.put('events', events)
  }

  async createItem(title: string): Promise<void> {
    await TimerItem.create({ title })
    this.record(`item:${title}`)
  }

  fail(label: string, message: string): void {
    this.record(`fail:${label}`)
    throw new Error(message)
  }

  failOnce(label: string, message: string): void {
    const key = `failed:${label}`

    if (this.ctx.storage.kv.get<boolean>(key) !== true) {
      this.ctx.storage.kv.put(key, true)
      this.record(`failOnce:first:${label}`)
      throw new Error(message)
    }

    this.record(`failOnce:second:${label}`)
  }

  throwNotFound(label: string): void {
    this.record(`notFound:${label}`)
    throw new RecordNotFound('TimerItem', 999)
  }

  async abortRun(label: string, succeedAfter?: number): Promise<void> {
    const countKey = `aborts:${label}`
    const runs = (this.ctx.storage.kv.get<number>(countKey) ?? 0) + 1
    this.ctx.storage.kv.put(countKey, runs)
    this.record(`abort:${label}:${runs}`)
    await this.ctx.storage.sync()

    if (succeedAfter === undefined || runs <= succeedAfter) {
      this.ctx.abort(`Crash on ${label} run ${runs}`)
    }
  }

  /** Resets the object without waiting for its storage first. */
  crash(): void {
    this.ctx.abort('Crash while running')
  }

  async restart(next: TimerDelay): Promise<void> {
    await this.ctx.storage.deleteAll()
    await this.laterIn(next, 'record', 'restarted')
  }

  async chain(remaining: number): Promise<void> {
    this.record(`chain:${remaining}`)

    if (remaining > 0) await this.laterIn('1 hour', 'chain', remaining - 1)
  }

  checkJobContext(label: string): void {
    const current = jobObjects(TimerStore).current()

    this.record(label, {
      insideObject: current,
      nativeName: this.ctx.id.name ?? null,
      sameInstance: TimerStore.current() === this,
    })
  }

  events(): unknown[] {
    return this.ctx.storage.kv.get<unknown[]>('events') ?? []
  }

  async items(): Promise<string[]> {
    return (await TimerItem.order('id')).map(({ title }) => title)
  }
}

export const timerStoreTables: ObjectTables = objectTables(TimerStore, [
  {
    name: '20261231000000_create_timer_items.sql',
    queries: [
      'CREATE TABLE timer_items (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)',
    ],
  },
])

const TimerWakePostModel: ReturnType<
  typeof Model.fields<
    typeof Model,
    {
      body: ReturnType<ReturnType<typeof string>['required']>
    }
  >
> = Model.fields({ body: string().required() })

class TimerWakePost extends TimerWakePostModel {
  static override tableName = 'timer_wake_posts'
}

export class TimerWakeStore extends DurableObject {
  static override models = [TimerWakePost]

  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env)
    timerHooks.open()
  }

  schedulePost(delay: TimerDelay, body: string): Promise<void> {
    return this.laterIn(delay, 'addPost', body)
  }

  scheduleFail(delay: TimerDelay): Promise<void> {
    return this.laterIn(delay, 'alwaysFail')
  }

  async addPost(body: string): Promise<void> {
    await TimerWakePost.create({ body })
  }

  alwaysFail(): void {
    const count = (this.ctx.storage.kv.get<number>('attempts') ?? 0) + 1
    this.ctx.storage.kv.put('attempts', count)
    throw new Error(`attempt ${count}`)
  }

  async bodies(): Promise<string[]> {
    return (await TimerWakePost.order('id')).map(({ body }) => body)
  }

  attempts(): number {
    return this.ctx.storage.kv.get<number>('attempts') ?? 0
  }
}

const initialWake: ObjectMigration = {
  name: '20261231080000_create_timer_wake_posts.sql',
  queries: [
    'CREATE TABLE timer_wake_posts (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)',
  ],
}

const wakeVersions = {
  initial: objectTables(TimerWakeStore, [initialWake]),
  brokenSql: objectTables(TimerWakeStore, [
    initialWake,
    {
      name: '20261231090000_broken.sql',
      queries: ['INSERT INTO missing_table VALUES (1)'],
    },
  ]),
  fixed: objectTables(TimerWakeStore, [
    initialWake,
    {
      name: '20261231090000_broken.sql',
      queries: ['ALTER TABLE timer_wake_posts ADD COLUMN note TEXT'],
    },
  ]),
}

let timerWakeVersion: keyof typeof wakeVersions = 'initial'

export function timerWakeWith(next: keyof typeof wakeVersions): void {
  timerWakeVersion = next
}

export const timerWakeTables: ObjectTables = {
  open(storage) {
    wakeVersions[timerWakeVersion].open(storage)
  },
  appliedMigrations: wakeVersions.initial.appliedMigrations,
  run: wakeVersions.initial.run,
}

export class TimerRegistryStore extends DurableObject {
  static readonly lookup = ['domain'] as const
  static override models = [TimerItem]

  scheduleItem(delay: TimerDelay, title: string): Promise<void> {
    return this.laterIn(delay, 'createItem', title)
  }

  async createItem(title: string): Promise<void> {
    await TimerItem.create({ title })
  }

  async titles(): Promise<string[]> {
    return (await TimerItem.order('id')).map(({ title }) => title)
  }
}

export const timerRegistryTables: ObjectTables = objectTables(
  TimerRegistryStore,
  [
    {
      name: '20261231000000_create_timer_items.sql',
      queries: [
        'CREATE TABLE timer_items (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)',
      ],
    },
  ],
)
