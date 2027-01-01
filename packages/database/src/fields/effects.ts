import { type ZodType } from 'zod'
import { type FieldSet } from './field.js'

/** A field whose immutable values can own data outside the row. */
export interface FieldEffects {
  readonly value: ZodType
  assign(value: unknown): unknown
  key(value: unknown): string | undefined
  prepare(value: unknown, objectId: string | undefined): Promise<unknown>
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
