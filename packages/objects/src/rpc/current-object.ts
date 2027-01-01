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

const current = new AsyncLocalStorage<CurrentObject>()

/** Remembers which object the code runs in. */
export function runInCurrentObject<Result>(
  object: CurrentObject,
  callback: () => Result,
): Result {
  return current.run(object, callback)
}

/** The name that Piston forwarded when Cloudflare supplies none. */
export function runningObjectName(id: DurableObjectId): string | undefined {
  const scope = current.getStore()

  return scope?.id.equals(id) ? scope.name : undefined
}

/** The object that code runs in, if any, with the ID that its name must have. */
export function currentJobObject():
  | (ObjectReference & {
      readonly id: DurableObjectId
      readonly object: ObjectClass
    })
  | undefined {
  const scope = current.getStore()

  if (scope === undefined) return undefined

  if (scope.name === undefined || scope.name === '') {
    throw new Error(
      `Cannot enqueue a job in ${scope.object.name} because this object has no name. Use a named Piston object or call enqueueJob({ job, args }) to run the job outside it.`,
    )
  }

  return {
    class: scope.object.name,
    name: scope.name,
    id: scope.id,
    object: scope.object,
  }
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

  if (scope.instance === undefined) {
    throw new Error(
      `${object.name}.current() was called while ${scope.object.name} is being constructed. Use this inside a constructor.`,
    )
  }

  // A base class accepts an instance of any class that extends it.
  if (!Object.prototype.isPrototypeOf.call(object.prototype, scope.instance)) {
    throw new Error(
      `${object.name}.current() was called inside ${scope.object.name}. Use an object handle to call the methods of ${object.name}.`,
    )
  }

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

export function inObjectTransaction(): boolean {
  return current.getStore()?.inTransaction === true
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
