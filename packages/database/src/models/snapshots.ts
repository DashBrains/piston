import { type EffectFields } from '../fields/index.js'

/** Clones mutable values without losing the class of an immutable field value. */
export function snapshot<Row extends Record<string, unknown>>(
  row: Row,
  effects: EffectFields,
): Row {
  if (effects.size === 0) return structuredClone(row)

  const mutable = { ...row }
  const immutable: Record<string, unknown> = {}

  for (const field of effects.keys()) {
    if (!Object.hasOwn(mutable, field)) continue

    immutable[field] = mutable[field]
    delete mutable[field]
  }

  return Object.assign(structuredClone(mutable), immutable)
}
