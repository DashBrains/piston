import { type jsonFields } from '../records/index.js'

/**
 * An association that no query has loaded yet. Awaiting it runs the query, and
 * awaiting it again runs it again.
 */
export abstract class Unloaded<T> implements PromiseLike<T> {
  // Lets TypeScript tell this from a loaded list or record.
  declare readonly id?: never
  declare readonly length?: never

  protected abstract load(): Promise<T>

  /** Stops a forgotten `await` from sending an empty object as JSON. */
  toJSON(): never {
    throw new Error(
      'An association that is not loaded cannot become JSON. Await it, or load it with include().',
    )
  }

  then<Result = T, Failure = never>(
    onResult?: ((value: T) => PromiseLike<Result> | Result) | null,
    onError?: ((reason: unknown) => Failure | PromiseLike<Failure>) | null,
  ): Promise<Failure | Result> {
    return this.load().then(onResult, onError)
  }
}

/** Accepts every `Unloaded`, whatever it loads. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyUnloaded = Unloaded<any>

/** The names of the associations that a query can still include. */
export type AssociationName<Model> = {
  [K in keyof Model & string]: Extract<Model[K], AnyUnloaded> extends never
    ? never
    : K
}[keyof Model & string]

/**
 * A record whose named associations can be read without `await`. A name that is
 * one of several, such as `'author' | 'post'`, leaves both as they were.
 */
export type Included<Model, Names extends readonly unknown[]> = Model &
  Loaded<Model, Names> & {
    readonly [jsonFields]: Loaded<Model, Names>
  }

type Loaded<Model, Names extends readonly unknown[]> = {
  readonly [K in keyof Model & Certain<Names>]: Exclude<Model[K], AnyUnloaded>
}

/** The names in a list that each stand for one association. */
type Certain<Names extends readonly unknown[]> = number extends Names['length']
  ? never
  : { [I in keyof Names]: Single<Names[I]> }[number]

type Single<Name, All = Name> = Name extends unknown
  ? [All] extends [Name]
    ? Name
    : never
  : never
