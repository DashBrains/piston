import { type ZodObject } from 'zod'

/**
 * What a model gives to controllers. This package does not import the
 * database package, so they agree on these names.
 */
export interface HasInputRules {
  '~input'(fields?: readonly string[]): ZodObject
}

/** A field may accept fewer values from a request than from application code. */
export type RequestValues<Values, Model> = Model extends {
  readonly '~request'?: infer Fields
}
  ? {
      [Key in keyof Values]: Key extends keyof Fields
        ? Fields[Key] | Extract<Values[Key], null | undefined>
        : Values[Key]
    }
  : Values

/** Its rules are those of a new record. */
export interface ModelConstructor extends HasInputRules {
  new (values: never): ModelInput
  /** Fields that a form accepts and never shows. */
  '~hidden'(): readonly string[]
}

/** A record. Its rules are those of a change. */
export interface ModelInput extends HasInputRules {
  readonly id: number
}

/** A `RecordInvalid`. That of a save knows its record, and that of a Durable Object's lookup has none. */
interface FailedSave extends Error {
  readonly errors: Readonly<Record<string, readonly string[]>>
  readonly '~record'?: ModelInput
}

export function isFailedSave(error: unknown): error is FailedSave {
  return (
    error instanceof Error &&
    error.name === 'RecordInvalid' &&
    'errors' in error
  )
}
