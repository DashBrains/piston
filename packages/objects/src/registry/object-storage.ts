import { type ObjectClass } from '../durable-object.js'
import { durableObjectStub } from '../rpc/client.js'
import { outgoingObjectError, restoreObjectError } from '../rpc/errors.js'
import {
  isRetiredObjectError,
  registryFor,
  retiredObjectMessage,
} from './connection.js'

const initializeObject = '~piston:initialize'
const retireObject = '~piston:retire'
const clearObject = '~piston:clear'
const marker = '~piston:registry'

export function canOpenObject(storage: DurableObjectStorage): boolean {
  return storage.kv.get(marker) === 'created'
}

async function markObject(storage: DurableObjectStorage): Promise<boolean> {
  if (storage.kv.get(marker) === 'deleting') return false

  storage.kv.put(marker, 'created')
  await storage.sync()

  return true
}

async function retireObjectInstance(ctx: DurableObjectState): Promise<void> {
  await ctx.blockConcurrencyWhile(async () => {
    // A second destroy can arrive after the first one cleared the storage.
    if (ctx.storage.kv.get(marker) !== undefined) {
      ctx.storage.kv.put(marker, 'deleting')
      await ctx.storage.sync()
    }

    ctx.abort(retiredObjectMessage, { retryAlarm: false })
  })
}

async function clearObjectStorage(ctx: DurableObjectState): Promise<void> {
  if (canOpenObject(ctx.storage)) {
    throw new Error('Retire the Durable Object before clearing its storage.')
  }

  await ctx.storage.deleteAll()
  await ctx.storage.sync()
}

function missingObject(object: ObjectClass, ctx: DurableObjectState): Error {
  return registryFor(object).notFound(ctx.id.name ?? String(ctx.id))
}

export function requireObjectMarker(
  object: ObjectClass,
  ctx: DurableObjectState,
): void {
  if (!canOpenObject(ctx.storage)) throw missingObject(object, ctx)
}

interface RegistryExport<Wrapper> {
  readonly object: ObjectClass
  readonly state: (instance: Wrapper) => DurableObjectState
  readonly open: (instance: Wrapper) => void
}

export function addRegistryMethods<Wrapper extends object>(
  prototype: Wrapper,
  { object, state, open }: RegistryExport<Wrapper>,
): void {
  Object.defineProperties(prototype, {
    [initializeObject]: {
      async value(this: Wrapper): Promise<void> {
        try {
          const registry = registryFor(object)
          const ctx = state(this)

          if (!(await markObject(ctx.storage))) {
            throw registry.notFound(ctx.id.name ?? String(ctx.id))
          }

          open(this)
        } catch (error) {
          throw outgoingObjectError(error)
        }
      },
    },
    [retireObject]: {
      value(this: Wrapper): Promise<void> {
        return retireObjectInstance(state(this))
      },
    },
    [clearObject]: {
      value(this: Wrapper): Promise<void> {
        return clearObjectStorage(state(this))
      },
    },
  })
}

async function call(
  object: ObjectClass,
  id: string,
  method: string,
): Promise<void> {
  const stub = durableObjectStub(object, id)
  await Reflect.apply(Reflect.get(stub, method), stub, [])
}

export async function wakeObject(
  object: ObjectClass,
  id: string,
): Promise<void> {
  try {
    await call(object, id, initializeObject)
  } catch (error) {
    throw restoreObjectError(error)
  }
}

export async function eraseObject(
  object: ObjectClass,
  id: string,
): Promise<void> {
  try {
    await call(object, id, retireObject)
  } catch (error) {
    // Aborting the first instance rejects the RPC. Use a fresh stub for the next call.
    if (!isRetiredObjectError(error)) throw error
  }

  await call(object, id, clearObject)
}
