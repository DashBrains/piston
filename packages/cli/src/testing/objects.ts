interface ObjectType<T extends object = object> {
  readonly name: string
  readonly prototype: T
  readonly lookup?: readonly string[] | undefined
  get(): object
  named(name: string): object
}

type ObjectState<C> = C extends new (
  ctx: infer State,
  ...args: never[]
) => unknown
  ? State
  : unknown

type ObjectEnv<C> = C extends new (
  ctx: never,
  env: infer Env,
  ...args: never[]
) => unknown
  ? Env
  : unknown

type InObject<C extends ObjectType> = C['prototype'] & {
  readonly ctx: ObjectState<C>
  readonly env: ObjectEnv<C>
}

export interface ObjectRunner {
  readonly runInDurableObject: <Result>(
    stub: unknown,
    callback: (instance: object) => Result | PromiseLike<Result>,
  ) => Promise<Result>
  readonly durableObjectStub: (object: ObjectType, name?: string) => unknown
  readonly runWithObjectInstance: <T extends object, Result>(
    object: ObjectType<T>,
    entrypoint: object,
    callback: (instance: T) => Result | PromiseLike<Result>,
  ) => Promise<Result>
  readonly runObjectTimers: <T extends object>(
    object: ObjectType<T>,
    entrypoint: object,
  ) => Promise<void>
}

let runner: ObjectRunner | undefined

/** Connects `runInObject` to the test Worker's Durable Objects runtime. */
export function setObjectRunner(next: ObjectRunner): void {
  runner = next
}

/** Runs a test callback inside the shared Durable Object for `object`. */
export function runInObject<C extends ObjectType, Result>(
  object: C & { readonly lookup?: undefined },
  callback: (instance: InObject<C>) => Result | PromiseLike<Result>,
): Promise<Result>
/** Runs a test callback inside the named Durable Object for `object`. */
export function runInObject<C extends ObjectType, Result>(
  object: C,
  name: string,
  callback: (instance: InObject<C>) => Result | PromiseLike<Result>,
): Promise<Result>

export async function runInObject<C extends ObjectType, Result>(
  object: C,
  nameOrCallback:
    string | ((instance: InObject<C>) => Result | PromiseLike<Result>),
  maybeCallback?: (instance: InObject<C>) => Result | PromiseLike<Result>,
): Promise<Result> {
  if (runner === undefined) {
    throw new Error(
      'runInObject() requires pistonTest() and an application that depends on @pistonjs/objects.',
    )
  }

  const name = typeof nameOrCallback === 'string' ? nameOrCallback : undefined

  if (name === undefined && object.lookup !== undefined) {
    throw new TypeError(
      `runInObject() needs the ID of a registered ${object.name}.`,
    )
  }

  const callback =
    typeof nameOrCallback === 'function' ? nameOrCallback : maybeCallback

  if (callback === undefined) {
    throw new TypeError('runInObject() needs a callback.')
  }

  const active = runner
  const stub = active.durableObjectStub(object, name)

  return active.runInDurableObject(stub, (entrypoint) =>
    active.runWithObjectInstance(object, entrypoint, (instance) =>
      callback(instance as InObject<C>),
    ),
  )
}

/** Runs waiting timers for the shared Durable Object for `object`. */
export function runTimers<C extends ObjectType>(
  object: C & { readonly lookup?: undefined },
): Promise<void>
/** Runs waiting timers for the named Durable Object for `object`. */
export function runTimers<C extends ObjectType>(
  object: C,
  name: string,
): Promise<void>

export async function runTimers<C extends ObjectType>(
  object: C,
  name?: string,
): Promise<void> {
  if (runner === undefined) {
    throw new Error(
      'runTimers() requires pistonTest() and an application that depends on @pistonjs/objects.',
    )
  }

  if (name === undefined && object.lookup !== undefined) {
    throw new TypeError(
      `runTimers() needs the ID of a registered ${object.name}.`,
    )
  }

  const active = runner
  const stub = active.durableObjectStub(object, name)

  await active.runInDurableObject(stub, (entrypoint) =>
    active.runObjectTimers(object, entrypoint),
  )
}
