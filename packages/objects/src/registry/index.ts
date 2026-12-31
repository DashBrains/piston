import { RecordNotFound } from '@pistonjs/database'
import { type ObjectClass } from '../durable-object.js'
import {
  type ObjectRegistry,
  type RegistryEntry,
  connectRegistry,
} from './connection.js'
import { lookupKey, lookupKeys, lookupTaken, readLookup } from './lookup.js'
import { RegisteredObject } from './model.js'
import { eraseObject, wakeObject } from './object-storage.js'
import { removeDeleting, reserve, transition, updateLookup } from './rows.js'

export { RegisteredObject } from './model.js'

const staleAfter = 10 * 60_000
const sweepLimit = 5
const pageSize = 100

/** Connects the generated Worker entry to the application's D1 registry. */
export function registerObjects(...classes: readonly ObjectClass[]): void {
  const registered = new Map<string, ObjectClass>()

  for (const object of classes) {
    if (object.lookup === undefined) continue

    const keys = lookupKeys(object.name, object.lookup)
    registered.set(object.name, object)
    connectRegistry(object, newRegistry(object, keys, registered))
  }
}

function newRegistry(
  object: ObjectClass,
  keys: readonly string[],
  registered: ReadonlyMap<string, ObjectClass>,
): ObjectRegistry {
  const { name } = object
  const records = RegisteredObject.where({ objectClass: name })
  const ready = records.where({ state: 'ready' })
  const notFound = (id: string): RecordNotFound => new RecordNotFound(name, id)

  function entry({ uuid, lookup }: RegisteredObject): RegistryEntry {
    const values: unknown = JSON.parse(lookup)

    return {
      id: uuid,
      lookup: keys.length === 0 ? {} : readLookup(name, keys, values),
    }
  }

  function requireLookup(): void {
    if (keys.length > 0) return

    throw new TypeError(
      `${name} has no lookup fields. Call ${name}.find(id) to find a registered object.`,
    )
  }

  async function erase(owner: ObjectClass, uuid: string): Promise<void> {
    await eraseObject(owner, uuid)
    await removeDeleting(uuid)
  }

  async function clearStale(
    row: RegisteredObject,
    cutoff: number,
  ): Promise<void> {
    if (row.updatedAt.getTime() >= cutoff) return

    const owner = registered.get(row.objectClass)

    if (owner === undefined) return

    if (row.state === 'pending') {
      if (!(await transition(row.uuid, 'pending', 'deleting', cutoff))) return
    } else if (row.state !== 'deleting') {
      return
    }

    await erase(owner, row.uuid)
  }

  async function sweep(): Promise<void> {
    try {
      const cutoff = Date.now() - staleAfter

      const rows = await RegisteredObject.where({
        objectClass: [...registered.keys()],
        state: ['pending', 'deleting'],
        updatedAt: { lt: new Date(cutoff) },
      })
        .order('updatedAt')
        .order('id')
        .limit(sweepLimit)

      for (const row of rows) {
        await clearStale(row, cutoff).catch(reportCleanupFailure)
      }
    } catch (error) {
      reportCleanupFailure(error)
    }
  }

  return {
    notFound,
    async create(input) {
      const lookup = readLookup(name, keys, input)
      const uuid = crypto.randomUUID()

      const row = {
        objectClass: name,
        uuid,
        lookup: JSON.stringify(lookup),
        lookupKey:
          keys.length === 0
            ? JSON.stringify([name, uuid])
            : lookupKey(name, lookup),
      }

      try {
        if (!(await reserve(row))) {
          const holding = await records
            .where({ lookupKey: row.lookupKey })
            .first()

          if (holding !== null) {
            await clearStale(holding, Date.now() - staleAfter).catch(
              reportCleanupFailure,
            )
          }

          if (!(await reserve(row))) throw lookupTaken(name, keys)
        }

        try {
          await wakeObject(object, uuid)
        } catch (error) {
          try {
            await transition(uuid, 'pending', 'deleting')
            await erase(object, uuid)
          } catch (cleanupError) {
            reportCleanupFailure(cleanupError)
          }

          throw error
        }

        if (!(await transition(uuid, 'pending', 'ready'))) {
          await erase(object, uuid)

          throw notFound(uuid)
        }

        return { id: uuid, lookup }
      } finally {
        await sweep()
      }
    },
    async find(id) {
      if (typeof id !== 'string' || id === '') throw notFound(id)

      const row = await ready.where({ uuid: id }).first()

      if (row === null) throw notFound(id)

      return entry(row)
    },
    async findBy(input) {
      requireLookup()
      const lookup = readLookup(name, keys, input)

      const row = await ready
        .where({ lookupKey: lookupKey(name, lookup) })
        .first()

      if (row === null) throw notFound(JSON.stringify(lookup))

      return entry(row)
    },
    async *all() {
      let after = 0

      while (true) {
        const rows = await ready
          .where({ id: { gt: after } })
          .order('id')
          .limit(pageSize)

        for (const row of rows) {
          after = row.id
          yield entry(row)
        }

        if (rows.length < pageSize) return
      }
    },
    async rename(id, input) {
      requireLookup()
      const lookup = readLookup(name, keys, input)

      const changed = await updateLookup({
        uuid: id,
        lookup: JSON.stringify(lookup),
        lookupKey: lookupKey(name, lookup),
      })

      if (!changed) {
        if ((await ready.where({ uuid: id }).first()) === null)
          throw notFound(id)

        throw lookupTaken(name, keys)
      }

      return { id, lookup }
    },
    async destroy(id) {
      try {
        const changed = await transition(id, 'ready', 'deleting')

        const deleting =
          changed ||
          (await records.where({ uuid: id, state: 'deleting' }).first()) !==
            null

        if (deleting) await erase(object, id)
      } finally {
        await sweep()
      }
    },
  }
}

function reportCleanupFailure(error: unknown): void {
  // eslint-disable-next-line no-console -- A cleanup failure must leave the original call's result intact.
  console.error(
    new Error(
      'Could not clean up a registered Durable Object. A later registry operation can retry.',
      { cause: error },
    ),
  )
}
