import { MigrationFailed, RecordNotFound } from '@pistonjs/database'
import {
  evictDurableObject,
  reset,
  runDurableObjectAlarm,
  runInDurableObject,
} from 'cloudflare:test'
import { env, exports } from 'cloudflare:workers'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Counter } from './counter.js'
import { expectEmpty, resetRegistry } from './registry-storage.js'
import {
  TimerRegistryStore,
  TimerStore,
  TimerWakeStore,
  timerHooks,
  timerWakeWith,
} from './timer-store.js'
import { DurableObject } from '@pistonjs/objects'
import {
  durableObjectStub,
  exportDurableObject,
  runObjectTimers,
} from '@pistonjs/objects/worker'

const timerPrefix = '~piston:timer:'

beforeEach(async () => {
  await reset()
  await resetRegistry()
  timerWakeWith('initial')
  timerHooks.run = () => {}
  timerHooks.open = () => {}
})

afterEach(() => {
  vi.restoreAllMocks()
})

async function storedTimers(
  stub: DurableObjectStub,
): Promise<Array<{ key: string; timer: Record<string, unknown> }>> {
  return runInDurableObject(stub, (_wrapper, { storage }) =>
    Array.from(
      storage.kv.list<Record<string, unknown>>({ prefix: timerPrefix }),
      ([key, timer]) => ({ key, timer }),
    ),
  )
}

async function currentAlarm(stub: DurableObjectStub): Promise<number | null> {
  return runInDurableObject(stub, (_wrapper, { storage }) => storage.getAlarm())
}

function futureStart(): number {
  return Date.now() + 86_400_000
}

test('runs several timers in due order with one alarm and supports models, rich values and >24h delays', async () => {
  const name = 'order'
  const stub = TimerStore.named(name)
  const native = durableObjectStub(TimerStore, name)
  const start = futureStart()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start)

  const when = new Date('2026-07-01T00:00:00Z')

  const payload = {
    when,
    bytes: new Uint8Array([1, 2, 3]),
    map: new Map([['a', 1]]),
    set: new Set(['x']),
    big: 42n,
  }

  await stub.scheduleRecord('2 days', 'two-days', payload)
  await stub.scheduleItem('10 seconds', 'first-item')
  await stub.scheduleRecord('10 seconds', 'tie-second')
  await stub.scheduleJobContextCheck('10 seconds', 'job-ctx')
  await stub.scheduleRecord('1 hour', 'one-hour')

  // Earliest timer is in 10 seconds, so the alarm points there.
  expect(await currentAlarm(native)).toBe(start + 10_000)
  expect((await storedTimers(native)).map(({ key }) => key)).toHaveLength(5)

  // Firing before due time does nothing and keeps the alarm intact.
  clock.mockReturnValue(start + 5_000)
  expect(await runDurableObjectAlarm(native)).toBe(true)
  expect(await stub.events()).toEqual([])
  expect(await currentAlarm(native)).toBe(start + 10_000)

  // At +10s, the three 10s timers run in scheduling order and alarm moves to +1h.
  clock.mockReturnValue(start + 10_000)
  expect(await runDurableObjectAlarm(native)).toBe(true)

  expect(await stub.events()).toEqual([
    'item:first-item',
    'tie-second',
    {
      label: 'job-ctx',
      extra: {
        insideObject: { class: 'TimerStore', name },
        nativeName: name,
        sameInstance: true,
      },
    },
  ])

  expect(await stub.items()).toEqual(['first-item'])
  expect(await currentAlarm(native)).toBe(start + 3_600_000)

  // At +1h, the 1h timer runs and alarm moves to +2d (no 24-hour cap).
  clock.mockReturnValue(start + 3_600_000)
  expect(await runDurableObjectAlarm(native)).toBe(true)
  expect(await currentAlarm(native)).toBe(start + 2 * 86_400_000)

  // At +2d, the 2d timer runs with structured-cloned arguments intact and clears the alarm.
  clock.mockReturnValue(start + 2 * 86_400_000)
  expect(await runDurableObjectAlarm(native)).toBe(true)
  expect(await currentAlarm(native)).toBeNull()
  expect(await storedTimers(native)).toEqual([])

  const events = await stub.events()

  expect(events.slice(3)).toEqual([
    'one-hour',
    { label: 'two-days', extra: payload },
  ])
})

test('recovers the object name when an alarm wakes it by opaque ID', async () => {
  const name = 'alarm-without-name'
  const namespace = exports.TimerStore
  const id = String(namespace.idFromName(name))
  const opaque = namespace.get(namespace.idFromString(id))
  const start = futureStart()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start)

  // Seed the saved address without supplying the name to Cloudflare.
  await runInDurableObject(opaque, (_wrapper, state) => {
    state.storage.kv.put('~piston:object-name', name)
  })

  await opaque.scheduleJobContextCheck('10 seconds', 'job-ctx')
  await evictDurableObject(opaque)

  clock.mockReturnValue(start + 10_000)
  expect(await runDurableObjectAlarm(opaque)).toBe(true)

  expect(await opaque.events()).toEqual([
    {
      label: 'job-ctx',
      extra: {
        insideObject: { class: 'TimerStore', name },
        nativeName: null,
        sameInstance: true,
      },
    },
  ])
})

test('keeps the alarm when a later timer is added and moves it when an earlier timer is added', async () => {
  const name = 'earlier-later'
  const stub = TimerStore.named(name)
  const native = durableObjectStub(TimerStore, name)
  const start = futureStart()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start)

  await stub.scheduleRecord('10 minutes', 'ten-min')
  expect(await currentAlarm(native)).toBe(start + 600_000)

  // A later timer must not move the alarm.
  await stub.scheduleRecord('1 hour', 'one-hour')
  expect(await currentAlarm(native)).toBe(start + 600_000)

  // An earlier timer moves the alarm earlier.
  await stub.scheduleRecord('30 seconds', 'thirty-sec')
  expect(await currentAlarm(native)).toBe(start + 30_000)

  clock.mockReturnValue(start + 30_000)
  expect(await runDurableObjectAlarm(native)).toBe(true)
  expect(await stub.events()).toEqual(['thirty-sec'])
  expect(await currentAlarm(native)).toBe(start + 600_000)

  clock.mockReturnValue(start + 600_000)
  expect(await runDurableObjectAlarm(native)).toBe(true)
  expect(await stub.events()).toEqual(['thirty-sec', 'ten-min'])
  expect(await currentAlarm(native)).toBe(start + 3_600_000)
})

test('keeps running other due timers when one timer fails or its method is gone', async () => {
  const name = 'isolated-failures'
  const stub = TimerStore.named(name)
  const native = durableObjectStub(TimerStore, name)
  const start = futureStart()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
  vi.spyOn(Math, 'random').mockReturnValue(0)
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})

  await stub.scheduleFailOnce('10 seconds', 'flaky', 'transient error')

  // Simulate a timer saved before a deploy removed `goneMethod`.
  await runInDurableObject(native, (_wrapper, { storage }) => {
    const dueAt = start + 10_000
    const key = `${timerPrefix}${String(dueAt).padStart(16, '0')}:0000000005`

    storage.kv.put(key, {
      method: 'goneMethod',
      args: [1],
      dueAt,
      attempt: 1,
    })
  })

  await stub.scheduleRecord('10 seconds', 'healthy')

  clock.mockReturnValue(start + 10_000)
  expect(await runDurableObjectAlarm(native)).toBe(true)

  // Both the flaky timer and the missing method failed, while healthy still ran.
  expect(await stub.events()).toEqual(['failOnce:first:flaky', 'healthy'])
  expect(await currentAlarm(native)).toBe(start + 13_000)

  expect(log).toHaveBeenCalledWith(
    expect.stringContaining('TimerStore(isolated-failures).goneMethod'),
    expect.objectContaining({
      message: expect.stringContaining('goneMethod'),
    }),
  )

  // On retry (+3s), flaky succeeds while goneMethod keeps retrying as an ordinary failure.
  clock.mockReturnValue(start + 13_000)
  expect(await runDurableObjectAlarm(native)).toBe(true)

  expect(await stub.events()).toEqual([
    'failOnce:first:flaky',
    'healthy',
    'failOnce:second:flaky',
  ])

  const remaining = await storedTimers(native)
  expect(remaining).toHaveLength(1)

  expect(remaining[0]?.timer).toMatchObject({
    method: 'goneMethod',
    attempt: 3,
  })
})

test('retries five times with growing waits, logs after the last attempt and drops RecordNotFound', async () => {
  const name = 'retries'
  const stub = TimerStore.named(name)
  const native = durableObjectStub(TimerStore, name)
  const start = futureStart()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
  vi.spyOn(Math, 'random').mockReturnValue(0)
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})

  await stub.scheduleFail('10 seconds', 'broken', 'still broken')

  let now = start + 10_000
  const expectedWaitsSeconds = [3, 18, 83, 258, 627]

  for (const [index, waitSeconds] of expectedWaitsSeconds.entries()) {
    clock.mockReturnValue(now)
    expect(await runDurableObjectAlarm(native)).toBe(true)

    const nextAt = now + waitSeconds * 1000
    expect(await currentAlarm(native)).toBe(nextAt)

    const timers = await storedTimers(native)
    expect(timers).toHaveLength(1)

    expect(timers[0]?.timer).toMatchObject({
      method: 'fail',
      attempt: index + 2,
      dueAt: nextAt,
    })

    now = nextAt
  }

  // Sixth and final attempt: logs class, object, method and cause, then deletes timer.
  log.mockClear()
  clock.mockReturnValue(now)
  expect(await runDurableObjectAlarm(native)).toBe(true)

  expect(await storedTimers(native)).toEqual([])
  expect(await currentAlarm(native)).toBeNull()
  expect(await stub.events()).toHaveLength(6)

  expect(log).toHaveBeenCalledWith(
    'Timer TimerStore(retries).fail, attempt 6: failed after 5 retries.',
    expect.objectContaining({ message: 'still broken' }),
  )

  // RecordNotFound ends the timer without retrying.
  log.mockClear()
  await stub.scheduleNotFound('5 seconds', 'missing')
  now += 5_000
  clock.mockReturnValue(now)
  expect(await runDurableObjectAlarm(native)).toBe(true)

  expect(await storedTimers(native)).toEqual([])
  expect(await currentAlarm(native)).toBeNull()
  expect(await stub.events()).toContain('notFound:missing')

  expect(log).toHaveBeenCalledWith(
    'Timer TimerStore(retries).throwNotFound, attempt 1: dropped.',
    expect.any(RecordNotFound),
  )

  // Jitter adds up to 15% before flooring to whole seconds (attempt 2: 18s -> 20s).
  vi.spyOn(Math, 'random').mockReturnValue(0.999)
  await stub.scheduleFail('5 seconds', 'jitter', 'jitter failure')
  now += 5_000
  clock.mockReturnValue(now)
  expect(await runDurableObjectAlarm(native)).toBe(true)
  now += 3_000
  clock.mockReturnValue(now)
  expect(await runDurableObjectAlarm(native)).toBe(true)
  expect(await currentAlarm(native)).toBe(now + 20_000)
})

test('resumes after a mid-run ctx.abort() and stops after the retry limit', async () => {
  const name = 'abort-recovery'
  const stub = TimerStore.named(name)
  const freshNative = () => durableObjectStub(TimerStore, name)
  const start = futureStart()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
  vi.spyOn(Math, 'random').mockReturnValue(0)

  // Crash once on attempt 1, succeed on attempt 2.
  await stub.scheduleAbort('10 seconds', 'once', 1)
  clock.mockReturnValue(start + 10_000)

  await expect(runDurableObjectAlarm(freshNative())).rejects.toThrow(
    'Crash on once run 1',
  )

  expect(await currentAlarm(freshNative())).toBe(start + 13_000)

  expect((await storedTimers(freshNative()))[0]?.timer).toMatchObject({
    method: 'abortRun',
    attempt: 2,
    dueAt: start + 13_000,
  })

  clock.mockReturnValue(start + 13_000)
  expect(await runDurableObjectAlarm(freshNative())).toBe(true)

  expect(await TimerStore.named(name).events()).toEqual([
    'abort:once:1',
    'abort:once:2',
  ])

  expect(await storedTimers(freshNative())).toEqual([])
  expect(await currentAlarm(freshNative())).toBeNull()

  // Crash on every attempt: stops after 6 attempts instead of repeating forever.
  let now = start + 20_000
  clock.mockReturnValue(now)
  await TimerStore.named(name).scheduleAbort('5 seconds', 'forever')
  now += 5_000

  const waits = [3, 18, 83, 258, 627]

  for (let attempt = 1; attempt <= 6; attempt += 1) {
    clock.mockReturnValue(now)

    await expect(runDurableObjectAlarm(freshNative())).rejects.toThrow(
      `Crash on forever run ${attempt}`,
    )

    const wait = waits[attempt - 1]

    if (wait !== undefined) {
      now += wait * 1000
      expect(await currentAlarm(freshNative())).toBe(now)
    }
  }

  // The reset hid the last result, so one more alarm reports it without a run.
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const reportAt = await currentAlarm(freshNative())
  clock.mockReturnValue(reportAt ?? 0)
  expect(await runDurableObjectAlarm(freshNative())).toBe(true)

  expect(log).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining('TimerStore(abort-recovery).abortRun'),
    expect.objectContaining({
      message: expect.stringContaining('without a recorded result'),
    }),
  )

  expect(await TimerStore.named(name).events()).toHaveLength(8)
  expect(await storedTimers(freshNative())).toEqual([])
  expect(await currentAlarm(freshNative())).toBeNull()
})

test('keeps a timer and its alarm when the object resets right after scheduling or while running', async () => {
  const name = 'reset-at-once'
  const native = () => durableObjectStub(TimerStore, name)
  const start = futureStart()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
  vi.spyOn(Math, 'random').mockReturnValue(0)

  const scheduleThenAbort = async () => {
    await TimerStore.named(name).scheduleThenAbort('10 seconds', 'kept')
  }

  await expect(scheduleThenAbort()).rejects.toThrow('Crash after scheduling')
  expect(await storedTimers(native())).toHaveLength(1)
  expect(await currentAlarm(native())).toBe(start + 10_000)

  clock.mockReturnValue(start + 10_000)
  expect(await runDurableObjectAlarm(native())).toBe(true)
  expect(await TimerStore.named(name).events()).toEqual(['kept'])

  await TimerStore.named(name).scheduleCrash('10 seconds')
  clock.mockReturnValue(start + 20_000)

  await expect(runDurableObjectAlarm(native())).rejects.toThrow(
    'Crash while running',
  )

  expect((await storedTimers(native()))[0]?.timer).toMatchObject({
    method: 'crash',
    attempt: 2,
  })

  expect(await currentAlarm(native())).toBe(start + 23_000)
})

test('keeps a timer that a running timer schedules after it clears the storage', async () => {
  const name = 'restart'
  const stub = TimerStore.named(name)
  const native = durableObjectStub(TimerStore, name)
  const start = futureStart()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
  vi.spyOn(Math, 'random').mockReturnValue(0)

  // The new timer is due at the moment the running timer would have retried.
  await stub.scheduleRestart('10 seconds', '3 seconds')
  clock.mockReturnValue(start + 10_000)
  expect(await runDurableObjectAlarm(native)).toBe(true)

  expect(await storedTimers(native)).toHaveLength(1)
  expect(await currentAlarm(native)).toBe(start + 13_000)

  clock.mockReturnValue(start + 13_000)
  expect(await runDurableObjectAlarm(native)).toBe(true)
  expect(await stub.events()).toEqual(['restarted'])
})

test('waits for the retry from the moment an attempt fails', async () => {
  const name = 'slow-failure'
  const native = durableObjectStub(TimerStore, name)
  let now = futureStart()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  vi.spyOn(Math, 'random').mockReturnValue(0)
  vi.spyOn(console, 'error').mockImplementation(() => {})

  timerHooks.run = () => {
    now += 30_000
    throw new Error('timeout')
  }

  await TimerStore.named(name).scheduleHook('10 seconds')
  now += 10_000
  expect(await runDurableObjectAlarm(native)).toBe(true)

  expect(await storedTimers(native)).toHaveLength(1)
  expect(await currentAlarm(native)).toBe(now + 3_000)
})

test('moves waiting timers to a new alarm after a slow one', async () => {
  const name = 'slow-run'
  const stub = TimerStore.named(name)
  const native = durableObjectStub(TimerStore, name)
  let now = futureStart()
  vi.spyOn(Date, 'now').mockImplementation(() => now)

  timerHooks.run = () => {
    now += 60_000
  }

  await stub.scheduleHook('10 seconds')
  await stub.scheduleRecord('10 seconds', 'next')
  now += 10_000
  const dueAt = now

  expect(await runDurableObjectAlarm(native)).toBe(true)
  expect(await stub.events()).toEqual([])
  expect(await currentAlarm(native)).toBe(dueAt)
  expect((await storedTimers(native))[0]?.timer.attempt).toBe(1)

  expect(await runDurableObjectAlarm(native)).toBe(true)
  expect(await stub.events()).toEqual(['next'])
  expect(await currentAlarm(native)).toBeNull()
})

test('runObjectTimers waits for an alarm that is running', async () => {
  const name = 'helper-and-alarm'
  const native = durableObjectStub(TimerStore, name)
  const started = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  let runs = 0

  timerHooks.run = async () => {
    runs += 1
    started.resolve()
    await finish.promise
  }

  await TimerStore.named(name).scheduleHook('1 day')

  await runInDurableObject(native, async (entrypoint, { storage }) => {
    const [[key, timer] = []] = storage.kv.list<object>({ prefix: timerPrefix })
    storage.kv.delete(key ?? '')
    storage.kv.put(key ?? '', { ...timer, dueAt: 0 })

    const alarm = entrypoint.alarm?.()
    const helper = runObjectTimers(TimerStore, entrypoint)
    await started.promise
    finish.resolve()
    await Promise.all([alarm, helper])
  })

  expect(runs).toBe(1)
  expect(await storedTimers(native)).toEqual([])
})

test('postpones timers while the constructor throws', async () => {
  const name = 'broken-constructor'
  const native = () => durableObjectStub(TimerWakeStore, name)
  const start = futureStart()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
  let opens = 0

  await TimerWakeStore.named(name).schedulePost('10 seconds', 'kept')
  await evictDurableObject(native())

  timerHooks.open = () => {
    opens += 1
    throw new RecordNotFound('TimerWakePost', 1)
  }

  clock.mockReturnValue(start + 10_000)

  await expect(runDurableObjectAlarm(native())).rejects.toThrow(
    'TimerWakePost 1 was not found.',
  )

  expect(opens).toBe(1)

  // A caller gets the error, and the next one gets a new object.
  const bodies = async () => TimerWakeStore.named(name).bodies()
  await expect(bodies()).rejects.toThrow('TimerWakePost 1 was not found.')
  expect(opens).toBe(2)

  timerHooks.open = () => {}
  expect(await bodies()).toEqual([])
  expect(await currentAlarm(native())).toBe(start + 70_000)
  expect((await storedTimers(native()))[0]?.timer.attempt).toBe(1)

  clock.mockReturnValue(start + 70_000)
  expect(await runDurableObjectAlarm(native())).toBe(true)
  expect(await bodies()).toEqual(['kept'])
})

test.for([{ timer: false }, { timer: true }])(
  'fails one call when a constructor throws once (timer waiting: $timer)',
  async ({ timer }) => {
    const name = `constructor-once-${timer}`
    const store = () => TimerWakeStore.named(name)
    const bodies = async () => store().bodies()

    if (timer) await store().schedulePost('1 day', 'later')
    else await bodies()

    await evictDurableObject(durableObjectStub(TimerWakeStore, name))
    let broken = true

    timerHooks.open = () => {
      if (!broken) return

      broken = false
      throw new RecordNotFound('TimerWakePost', 1)
    }

    await expect(bodies()).rejects.toBeInstanceOf(RecordNotFound)
    expect(await bodies()).toEqual([])
  },
)

test('refuses an alarm that is a field, because Cloudflare never calls it', async () => {
  class FieldAlarm extends DurableObject {
    override alarm = async () => {}
  }

  const FieldAlarmExport = exportDurableObject(FieldAlarm)

  await runInDurableObject(
    durableObjectStub(TimerStore, 'field-alarm'),
    (_wrapper, state) => {
      expect(() => new FieldAlarmExport(state, env)).toThrow(
        'FieldAlarm declares alarm as a field',
      )
    },
  )
})

test('gives a timer without a delay its own alarm and refuses dates an alarm cannot hold', async () => {
  const name = 'delay-limits'
  const stub = TimerStore.named(name)
  const native = durableObjectStub(TimerStore, name)
  const start = futureStart()
  vi.spyOn(Date, 'now').mockReturnValue(start)

  await stub.scheduleRecord('0 seconds', 'now')
  expect(await currentAlarm(native)).toBe(start + 1)

  await expect(
    stub.scheduleRecord('1000000000000 seconds', 'too-late'),
  ).rejects.toThrow(/TimerStore\.laterIn\(\).*record\(\).*year 2262/)

  expect(await storedTimers(native)).toHaveLength(1)
})

test('keeps timers across a failing migration without counting an attempt', async () => {
  const name = 'migration-timer'
  const stub = TimerWakeStore.named(name)
  const native = durableObjectStub(TimerWakeStore, name)
  const start = futureStart()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
  vi.spyOn(Math, 'random').mockReturnValue(0)
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})

  await stub.schedulePost('10 seconds', 'survived-migration')
  await stub.scheduleFail('10 seconds')
  await evictDurableObject(native)
  timerWakeWith('brokenSql')

  // Alarm fires while the migration is broken: postponeAlarm keeps both timers at attempt 1.
  clock.mockReturnValue(start + 10_000)
  expect(await runDurableObjectAlarm(native)).toBe(true)
  expect(log).toHaveBeenCalledWith(expect.any(MigrationFailed))
  expect(await currentAlarm(native)).toBe(start + 70_000)

  const afterFailure = await storedTimers(native)
  expect(afterFailure).toHaveLength(2)
  expect(afterFailure.every(({ timer }) => timer.attempt === 1)).toBe(true)

  // Fix migration and fire the postponed alarm: post runs, failing timer still gets all 6 attempts.
  await evictDurableObject(native)
  timerWakeWith('fixed')
  let now = start + 70_000
  clock.mockReturnValue(now)
  expect(await runDurableObjectAlarm(native)).toBe(true)
  expect(await stub.bodies()).toEqual(['survived-migration'])
  expect(await stub.attempts()).toBe(1)

  for (const wait of [3, 18, 83, 258, 627]) {
    now += wait * 1000
    clock.mockReturnValue(now)
    expect(await runDurableObjectAlarm(native)).toBe(true)
  }

  expect(await stub.attempts()).toBe(6)
  expect(await storedTimers(native)).toEqual([])
})

test('refuses model records, uncloneable arguments, bad delays and invalid method names', async () => {
  const name = 'validation'
  const stub = TimerStore.named(name)
  const native = durableObjectStub(TimerStore, name)

  for (const place of ['argument', 'array', 'map', 'instance'] as const) {
    await expect(stub.scheduleModelRecord(place), place).rejects.toThrow(
      /TimerItem record.*TimerStore\.record\(\).*Pass its ID/i,
    )
  }

  for (const kind of ['function', 'symbol', 'response'] as const) {
    await expect(stub.scheduleBadArg(kind)).rejects.toThrow(
      /TimerStore\.record\(\)/,
    )
  }

  for (const delay of ['', '-1 second', '1.5 hours', '1 week', '10']) {
    await expect(stub.scheduleBadDelay(delay)).rejects.toThrow(
      'A delay must be a whole number of seconds, minutes, hours or days.',
    )
  }

  await expect(stub.scheduleBadDelay('999999999999999 days')).rejects.toThrow(
    'A delay is too long. Use a shorter duration.',
  )

  for (const method of [
    '',
    'missing',
    'alarm',
    'fetch',
    'laterIn',
    'cached',
    '~piston:request',
  ]) {
    await expect(stub.scheduleBadMethod(method), method).rejects.toThrow(
      TypeError,
    )
  }

  expect(await storedTimers(native)).toEqual([])
  expect(await currentAlarm(native)).toBeNull()
})

test('refuses laterIn on a class with its own alarm() while keeping its alarm working', async () => {
  const name = 'custom-alarm'
  const stub = Counter.named(name)
  const native = durableObjectStub(Counter, name)

  await expect(stub.tryLaterIn()).rejects.toThrow(
    /Counter defines its own alarm\(\).*Replace alarm\(\) with laterIn\(\)/,
  )

  await runInDurableObject(native, (_wrapper, { storage }) =>
    storage.setAlarm(Date.now() + 60_000),
  )

  expect(await runDurableObjectAlarm(native)).toBe(true)
  expect(await stub.add(0)).toBe(10)
})

test('removes timers on registered object destroy, ignores late alarms and rejects unknown IDs', async () => {
  const unknownId = crypto.randomUUID()

  await expect(
    TimerRegistryStore.get(unknownId).scheduleItem('1 minute', 'ghost'),
  ).rejects.toBeInstanceOf(RecordNotFound)

  await expectEmpty(durableObjectStub(TimerRegistryStore, unknownId))

  const store = await TimerRegistryStore.create({ domain: 'timers.example' })
  const freshNative = () => durableObjectStub(TimerRegistryStore, store.id)

  await store.scheduleItem('10 minutes', 'pending')
  expect(await storedTimers(freshNative())).toHaveLength(1)
  expect(await currentAlarm(freshNative())).not.toBeNull()

  await store.destroy()
  await expectEmpty(freshNative())
  expect(await currentAlarm(freshNative())).toBeNull()

  // Simulate a late alarm arriving after destroy: does nothing and leaves storage empty.
  await runInDurableObject(freshNative(), async (wrapper) => {
    await wrapper.alarm?.()
  })

  await expectEmpty(freshNative())
})

test('runObjectTimers ignores the clock, runs chained timers, drops RecordNotFound, rethrows errors and stops loops', async () => {
  const name = 'helper'
  const stub = TimerStore.named(name)
  const native = durableObjectStub(TimerStore, name)
  const start = futureStart()
  vi.spyOn(Date, 'now').mockReturnValue(start)
  vi.spyOn(console, 'error').mockImplementation(() => {})

  await stub.scheduleChain('2 days', 2)
  await stub.scheduleNotFound('1 day', 'dropped')

  await runInDurableObject(native, (entrypoint) =>
    runObjectTimers(TimerStore, entrypoint),
  )

  expect(await stub.events()).toEqual([
    'notFound:dropped',
    'chain:2',
    'chain:1',
    'chain:0',
  ])

  expect(await storedTimers(native)).toEqual([])
  expect(await currentAlarm(native)).toBeNull()

  // Errors propagate directly with their original stack instead of retrying.
  await stub.scheduleFail('1 hour', 'direct', 'direct failure')

  await expect(
    runInDurableObject(native, (entrypoint) =>
      runObjectTimers(TimerStore, entrypoint),
    ),
  ).rejects.toMatchObject({
    message: 'direct failure',
    stack: expect.stringContaining('timer-store'),
  })

  // Loop guard stops at 1,000 timers.
  await stub.scheduleChain('1 hour', 1005)

  await expect(
    runInDurableObject(native, (entrypoint) =>
      runObjectTimers(TimerStore, entrypoint),
    ),
  ).rejects.toThrow('runTimers() reached 1000 timers')
})

test('fires a real 1-second alarm under workerd', async () => {
  const stub = TimerStore.named('real-one-second-alarm')

  await stub.scheduleRecord('1 second', 'real-alarm')

  await vi.waitFor(
    async () => {
      expect(await stub.events()).toEqual(['real-alarm'])
    },
    { timeout: 5_000, interval: 100 },
  )
})
