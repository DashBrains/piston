import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test'
import { exports, withExports } from 'cloudflare:workers'
import { expect, test, vi } from 'vitest'
import { Counter } from './counter.js'
import { DurableObject } from '@pistonjs/objects'
import {
  durableObjectStub,
  jobObjects,
  objectInstance,
  runWithObjectInstance,
} from '@pistonjs/objects/worker'

test('finds unbound namespaces and maintains separate shared and named state', async () => {
  const response = await exports.default.fetch('https://worker.test/binding')
  expect(await response.json()).toEqual({ hasEnvBinding: false, count: 1 })

  expect(await Counter.get().add(2)).toBe(2)
  expect(await Counter.named('first').add(3)).toBe(3)
  expect(await Counter.named('second').add(5)).toBe(5)
  expect(await Counter.get().add(1)).toBe(3)
  expect(await Counter.named('first').add(1)).toBe(4)
  expect(await Counter.named('second').add(1)).toBe(6)
  expect(await Counter.named('first').addElsewhere('second', 2)).toBe(8)
})

test('rejects empty and reserved names and explains a missing namespace', () => {
  class Missing extends DurableObject {}

  expect(() => Counter.named('')).toThrow('needs a non-empty name')
  expect(() => Counter.named('~piston:shared')).toThrow('Call Counter.get()')
  expect(() => Missing.get()).toThrow('Put the class in app/objects/')
})

test('passes the configured location hint to the native namespace', async () => {
  class DefaultLocation extends DurableObject {}

  const getByName = vi.fn()

  await withExports(
    { Counter: { getByName }, DefaultLocation: { getByName } },
    async () => {
      Counter.get()
      Counter.named('europe')
      DefaultLocation.named('default')
    },
  )

  expect(getByName.mock.calls).toEqual([
    ['~piston:shared', { locationHint: 'weur' }],
    ['europe', { locationHint: 'weur' }],
    ['default'],
  ])
})

test('exposes prototype methods, with no thenable or handlers on the Piston stub', async () => {
  const stub = Counter.named('methods')
  expect(await stub).toBe(stub)
  expect(await stub.inherited('method')).toBe('inherited method')
  expect(await stub.hiddenLocally()).toBe('private method')

  for (const name of [
    'then',
    'cached',
    'transaction',
    'laterIn',
    'constructor',
    'field',
    'countLabel',
    'hidden',
    '#hidden',
    'fetch',
    'alarm',
    'connect',
    'webSocketMessage',
    'webSocketClose',
    'webSocketError',
  ]) {
    expect(Reflect.get(stub, name), name).toBeUndefined()
  }

  const native = exports.Counter.getByName('methods')
  expect(await Reflect.get(native, 'appPrivate')()).toBe('method')

  for (const name of [
    'hidden',
    '#hidden',
    'cached',
    'laterIn',
    'transaction',
  ]) {
    let error: unknown

    try {
      await Reflect.get(native, name)()
    } catch (failure) {
      error = failure
    }

    expect(error, name).toBeInstanceOf(TypeError)
  }
})

test('an object opened by an opaque ID cannot silently enqueue jobs outside', async () => {
  const namespace = exports.Counter
  const stub = namespace.get(namespace.newUniqueId())
  const jobs = jobObjects(Counter)

  expect(jobs.current()).toBeUndefined()

  await runInDurableObject(stub, (entry) =>
    runWithObjectInstance(Counter, entry, (instance) => {
      expect(Counter.current()).toBe(instance)
      expect(jobs.current).toThrow(/Counter.*has no name.*enqueueJob/)
    }),
  )
})

test('native calls and test callbacks use the same application instance', async () => {
  const native = exports.Counter.getByName('native')
  expect(await native.add(3)).toBe(3)

  await runInDurableObject(
    durableObjectStub(Counter, 'native'),
    async (instance, state) => {
      const counter = objectInstance(Counter, instance)
      expect(counter).toBeInstanceOf(Counter)
      expect(await counter.add(2)).toBe(5)
      await state.storage.setAlarm(Date.now() + 60_000)
    },
  )

  expect(await runDurableObjectAlarm(native)).toBe(true)
  const response = await native.fetch('https://worker.test/status')

  expect(await response.json()).toEqual({
    path: '/status',
    count: 15,
    name: 'native',
  })

  expect(await Counter.named('native').add(1)).toBe(16)
})
