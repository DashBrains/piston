import { AsyncLocalStorage } from 'node:async_hooks'
import { type DurableObject, type ObjectClass } from '../durable-object.js'

export interface ObjectReference {
  readonly class: string
  readonly name: string
}

interface CurrentObject {
  readonly id: DurableObjectId
  readonly object: ObjectClass
  readonly name: string | undefined
  readonly instance: DurableObject<unknown> | undefined
  readonly inTransaction?: boolean
}

const nameKey = '~piston:object-name'
const current = new AsyncLocalStorage<CurrentObject>()

/** Saves the address for events that wake the object with only its ID. */
export function rememberObjectName(
  { id, storage }: DurableObjectState,
  forwarded?: string,
): string | undefined {
  const saved = storage.kv.get<string>(nameKey)
  const name = id.name ?? saved ?? forwarded

  if (name !== undefined && saved === undefined) storage.kv.put(nameKey, name)

  return name
}

export function objectName({
  id,
  storage,
}: DurableObjectState): string | undefined {
  return id.name ?? storage.kv.get<string>(nameKey)
}

/** Remembers which object the code runs in. */
export function runInCurrentObject<Result>(
  object: CurrentObject,
  callback: () => Result,
): Result {
  return current.run(object, callback)
}

/** The address of the running object, if any. */
export function currentJobObject(): ObjectReference | undefined {
  const scope = current.getStore()

  if (scope === undefined) return undefined

  if (scope.name === undefined || scope.name === '') {
    throw new Error(
      `Cannot enqueue a job in ${scope.object.name} because this object has no name. Use a named Piston object or call enqueueJob({ job, args }) to run the job outside it.`,
    )
  }

  return { class: scope.object.name, name: scope.name }
}

export function currentObject<T extends DurableObject<unknown>>(
  object: ObjectClass<T>,
): T {
  const scope = current.getStore()

  if (scope === undefined) {
    throw new Error(
      `${object.name}.current() was called outside a Durable Object. Call it inside ${object.name} or use an object handle to call its methods.`,
    )
  }

  if (scope.object !== object || scope.instance === undefined) {
    throw new Error(
      `${object.name}.current() has no running ${object.name} instance in ${scope.object.name}. Call it after ${object.name} has been constructed and while running inside it.`,
    )
  }

  // The wrapper supplies the instance created by this class.
  return scope.instance as T
}

export async function runInObjectTransaction<Result>(
  callback: () => Result | PromiseLike<Result>,
): Promise<Result> {
  const scope = current.getStore()

  if (scope === undefined || scope.inTransaction) return callback()

  const transactionScope = { ...scope, inTransaction: true }

  try {
    return await current.run(transactionScope, callback)
  } finally {
    transactionScope.inTransaction = false
  }
}

export function rejectTransactionSelfCall(stub: DurableObjectStub): void {
  const scope = current.getStore()

  if (scope?.inTransaction && scope.id.equals(stub.id)) {
    throw new Error(
      `${scope.object.name} cannot call itself over RPC during a transaction. Call the method on ${scope.object.name}.current() or this instead.`,
    )
  }
}

export function currentObjectId(): DurableObjectId | undefined {
  return current.getStore()?.id
}
