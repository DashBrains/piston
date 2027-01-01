import { type Duration } from '@pistonjs/core/duration'
import { type DurableObject } from '../durable-object.js'
import { type ReservedMethod } from '../rpc/names.js'

export type TimerDelay = Duration

export type TimerMethod<Name extends string> = Name extends
  keyof DurableObject<unknown> | ReservedMethod
  ? never
  : Name

/** Restores mutability to `const`-inferred literal arguments so methods with mutable parameters accept them. */
type StoredValue<T> = 0 extends 1 & T
  ? T
  : T extends
        | Date
        | RegExp
        | ArrayBuffer
        | ArrayBufferView
        | ReadonlyMap<unknown, unknown>
        | ReadonlySet<unknown>
        | ((...args: never[]) => unknown)
    ? T
    : T extends readonly unknown[]
      ? { -readonly [K in keyof T]: StoredValue<T[K]> }
      : T extends object
        ? { -readonly [K in keyof T]: StoredValue<T[K]> }
        : T

export type TimerArgs<Args extends readonly unknown[]> = {
  -readonly [K in keyof Args]: StoredValue<Args[K]>
}

export interface StoredTimer {
  readonly method: string
  readonly args: readonly unknown[]
  readonly dueAt: number
  readonly attempt: number
}
