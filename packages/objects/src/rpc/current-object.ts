import { AsyncLocalStorage } from 'node:async_hooks'

export interface ObjectReference {
  readonly class: string
  readonly name: string
}

interface CurrentObject {
  readonly id: DurableObjectId
  /** Set while a request or job runs inside, so its jobs return here. */
  readonly jobObject?: ObjectReference | undefined
}

const current = new AsyncLocalStorage<CurrentObject>()

/** Remembers which object the code runs in. */
export function runInCurrentObject<Result>(
  object: CurrentObject,
  callback: () => Result,
): Result {
  return current.run(object, callback)
}

/** The object whose request or job is running now. */
export function currentJobObject(): ObjectReference | undefined {
  return current.getStore()?.jobObject
}

export function currentObjectId(): DurableObjectId | undefined {
  return current.getStore()?.id
}
