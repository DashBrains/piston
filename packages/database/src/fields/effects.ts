import { type ZodType } from 'zod'
import { type FieldSet } from './field.js'

export interface FieldLocation {
  readonly objectId: string | undefined
  readonly table: string
  readonly column: string
  /** Whether a Durable Object storage transaction is open. */
  readonly isInTransaction: boolean
}

/** A field whose immutable values can own data outside the row. */
export interface FieldEffects {
  readonly value: ZodType
  assign(value: unknown): unknown
  key(value: unknown): string | undefined
  prepare(value: unknown, location: FieldLocation): Promise<unknown>
  json?(value: unknown): unknown
  remove(keys: string[]): Promise<void>
}

export type EffectFields = ReadonlyMap<string, FieldEffects>

const byDefinition = new WeakMap<FieldSet, EffectFields>()
const noEffects: EffectFields = new Map()

export function effectFields(fields: FieldSet | undefined): EffectFields {
  if (fields === undefined) return noEffects

  const known = byDefinition.get(fields)

  if (known !== undefined) return known

  const effects = new Map<string, FieldEffects>()

  for (const [name, field] of Object.entries(fields)) {
    const hook = field['~effects']

    if (hook !== undefined) effects.set(name, hook)
  }

  const result = effects.size === 0 ? noEffects : effects
  byDefinition.set(fields, result)

  return result
}
