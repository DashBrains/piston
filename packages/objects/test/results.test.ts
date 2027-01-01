import { ApplicationError, InvalidInput, RouteNotFound } from '@pistonjs/core'
import {
  RecordHasChildren,
  RecordInvalid,
  RecordNotFound,
} from '@pistonjs/database'
import { env, exports } from 'cloudflare:workers'
import { expect, test, vi } from 'vitest'
import {
  ImportFailed,
  Library,
  LimitReached,
  PlainFailure,
  UnexpectedError,
} from './library.js'
import { registerObjectErrors } from '@pistonjs/objects/worker'

test('converts records in arrays and objects only at the RPC boundary', async () => {
  const library = Library.get()
  const direct = await library.note()
  const nested = await library.nested()

  expect(direct).toEqual({
    id: undefined,
    title: 'A note',
    createdAt: undefined,
    updatedAt: undefined,
  })

  expect(nested).toEqual({ notes: [direct], inner: { note: direct } })
  expect(await library.noteArray()).toEqual([direct])
  expect(nested.notes[0]).toBe(nested.inner.note)
  expect(Object.getPrototypeOf(direct)).toBe(Object.prototype)
  expect(direct).not.toHaveProperty('secret')
  expect(direct).not.toHaveProperty('save')
  expect(await library.localSecret()).toBe('private note data')

  const native = exports.Library.getByName('native')
  expect(await native.note()).toEqual(direct)
})

test('awaits a real D1 model query before converting each row', async () => {
  await env.DB.prepare(
    'CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT, secret TEXT, created_at INTEGER, updated_at INTEGER)',
  ).run()

  await env.DB.prepare('INSERT INTO notes VALUES (?, ?, ?, ?, ?)')
    .bind(1, 'Published', 'hidden', 1700000000000, 1700000000000)
    .run()

  const notes = await Library.named('query').notes()

  expect(notes).toEqual([
    {
      id: 1,
      title: 'Published',
      createdAt: new Date(1700000000000),
      updatedAt: new Date(1700000000000),
    },
  ])

  expect(await Library.named('query').findNote(1)).toEqual(notes[0])
})

test('preserves native RPC results', async () => {
  const { date, map, set, stream } = await Library.get().values()
  expect(date).toEqual(new Date('2026-01-01T00:00:00Z'))
  expect(map).toEqual(new Map([[1, 'one']]))
  expect(set).toEqual(new Set([1]))
  expect(await new Response(stream).text()).toBe('stream')
})

test('serializes response values with toJSON before sending them through RPC', async () => {
  expect(await Library.get().downloads()).toEqual([{ name: 'file' }])
})

const answers = [
  ['missing', RecordNotFound, 404],
  ['children', RecordHasChildren, 409],
  ['invalid', RecordInvalid, 422],
  ['input', InvalidInput, 422],
  ['route', RouteNotFound, 404],
  ['application', ApplicationError, 422],
  ['limit', LimitReached, 429],
  ['getter', LimitReached, 429],
  ['import', ImportFailed, 409],
  ['plain', PlainFailure, 500],
  ['type', TypeError, 500],
  ['unexpected', Error, 500],
] as const

test.each(answers)(
  'restores the %s error class and keeps its HTTP answer',
  async (kind, errorClass, status) => {
    const error = await rejected(() => Library.get().fail(kind))
    expect(error).toBeInstanceOf(errorClass)

    if (kind === 'limit') expect(error).toHaveProperty('limit', 3)

    if (kind === 'unexpected') {
      expect(error).not.toBeInstanceOf(UnexpectedError)

      expect(error).toMatchObject({
        name: 'UnexpectedError',
        message: 'private failure details',
      })
    }

    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    try {
      const headers = { accept: 'application/json' }

      const remote = await exports.default.fetch(
        `https://worker.test/remote/${kind}`,
        { headers },
      )

      const local = await exports.default.fetch(
        `https://worker.test/local/${kind}`,
        { headers },
      )

      expect(remote.status).toBe(status)
      const answer = await remote.json()
      expect(answer).toEqual(await local.json())

      if (kind === 'unexpected') {
        expect(answer).toEqual({
          error: { code: 'internal_error', message: 'Internal server error.' },
        })
      }
    } finally {
      log.mockRestore()
    }
  },
)

test('keeps the class of an error with a property named constructor', async () => {
  const error = await rejected(() => Library.get().fail('metadata'))
  expect(error).toBeInstanceOf(LimitReached)
  expect(Object.hasOwn(error as Error, 'constructor')).toBe(false)
})

test.each(['name', 'class'])('does not trust a borrowed %s', async (part) => {
  const kind = `borrowed ${part}`
  const error = await rejected(() => Library.get().fail(kind))
  expect(error).toBeInstanceOf(Error)
  expect(error).not.toBeInstanceOf(LimitReached)

  const log = vi.spyOn(console, 'error').mockImplementation(() => {})

  try {
    const answer = await exports.default.fetch(
      `https://worker.test/remote/${encodeURIComponent(kind)}`,
      { headers: { accept: 'application/json' } },
    )

    expect(answer.status).toBe(500)
    expect(await answer.text()).not.toContain('private token')
  } finally {
    log.mockRestore()
  }
})

test('keeps the cause and a custom name of an error', async () => {
  const error = await rejected(() => Library.get().fail('cause'))

  expect(error).toMatchObject({
    name: 'BadImport',
    cause: { name: 'RecordNotFound', id: 7 },
  })

  expect((error as Error).cause).toBeInstanceOf(RecordNotFound)
  expect(Object.getOwnPropertyNames(error)).not.toContain('~class')
})

test('gives the first caller of a cached record the same data as the next', async () => {
  const library = Library.named('cached note')
  const first = await library.cachedNote()

  expect(first).toEqual(await library.note())
  expect(await library.cachedNote()).toEqual(first)
  expect(first).not.toHaveProperty('secret')
})

test('returns stubs and runs the disposer of a result', async () => {
  const library = Library.named('stubs')
  const cursor = await library.cursor()
  expect(await cursor.next()).toBe(1)
  expect(await cursor.next()).toBe(2)
  cursor[Symbol.dispose]()

  const result = await library.disposable()
  expect(result.value).toBe(1)
  result[Symbol.dispose]()

  await vi.waitFor(async () => {
    expect(await library.disposals()).toBe(1)
  })
})

test('carries validation fields without the failed record reference', async () => {
  const error = await rejected(() => Library.get().saveInvalid())

  expect(error).toBeInstanceOf(RecordInvalid)

  expect(error).toMatchObject({
    name: 'RecordInvalid',
    model: 'Note',
    errors: { title: [expect.any(String)] },
  })

  expect(error).not.toHaveProperty('~record')
})

async function rejected(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run()
  } catch (error) {
    return error
  }

  throw new Error('Expected the call to fail.')
}

test('refuses two error classes with one name', () => {
  const imposter = class RecordNotFound extends ApplicationError {}

  expect(() => {
    registerObjectErrors({ RecordNotFound }, { RecordNotFound: imposter })
  }).toThrow('Two error classes have the name RecordNotFound.')

  expect(() => {
    registerObjectErrors({ RecordNotFound }, { again: RecordNotFound })
  }).not.toThrow()
})
